export { RequestBody } from '~/body';
import { request } from '~/request';
import type { FetchOptions, RequestOptions, RuntimeOptions } from '~/request';
import type { MethodsFor, OperationAt, PathsFor, RequiredKeys } from '~/operation';
import type { ClientResponse } from '~/response';

export type { Fetch, FetchOptions, FetchRequest, Middleware, Next } from '~/request';
export type { ClientResponse, TypedResponse } from '~/response';
// For wrappers that keep the client's per-path typing.
export type { MethodsFor, OperationAt, PathsFor, RequiredKeys } from '~/operation';
export type { QuerySerializerOptions, QuerySerializer, PathSerializer } from '~/serialize';

export type GetOptions<Operation> = FetchOptions<Operation, 'GET'> & { method?: 'GET' | 'get' };
export type GetArguments<Operation> = [GetOptions<Operation>] extends [never]
  ? [options: never]
  : [RequiredKeys<GetOptions<Operation>>] extends [never]
    ? [options?: GetOptions<Operation>]
    : [options: GetOptions<Operation>];

// Distribute method unions so a possible GET cannot accidentally accept a POST payload.
export type MethodOptions<
  Schema,
  Path extends keyof Schema,
  Method extends string,
> = Method extends string
  ? { method: Method } & FetchOptions<OperationAt<Schema, Path, Method>, Method>
  : never;

/** Why a call failed: an error response, or what was thrown (network, abort, middleware). */
export type Failure = { response: Response } | { thrown: unknown };

/** With an Error type, `error` is required and calls resolve `[response, error]`. */
export type ClientOptions<Error = never> = RequestOptions &
  ([Error] extends [never]
    ? { error?: never }
    : { error(failure: Failure): Error | Promise<Error> });

// Only an ok response survives as the first element; a failure is always the error.
type Result<Response, Error> = [Error] extends [never]
  ? Response
  : [Extract<Response, { ok: true }>, null] | [null, Error];

export interface Client<Schema, Error = never> {
  // Untyped escape hatch: only a wide `string` path (not a literal) gets the raw Response.
  <Path extends string>(
    path: Path & (string extends NoInfer<Path> ? unknown : never),
    options?: RuntimeOptions,
  ): Promise<[Error] extends [never] ? Response : [Response, null] | [null, Error]>;

  <Path extends PathsFor<Schema, 'GET'>>(
    path: Path,
    ...options: GetArguments<OperationAt<Schema, NoInfer<Path>, 'GET'>>
  ): Promise<Result<ClientResponse<OperationAt<Schema, Path, 'GET'>, 'GET'>, Error>>;

  <Path extends keyof Schema & string, Method extends MethodsFor<Schema, NoInfer<Path>>>(
    path: Path,
    options: { method: Method } & MethodOptions<Schema, NoInfer<Path>, NoInfer<Method>>,
  ): Promise<Result<ClientResponse<OperationAt<Schema, Path, Method>, Method>, Error>>;
}

/**
 * Callable Fetch: request types are erased and the response is never wrapped or consumed.
 * With `error`, calls never reject; failures resolve `[null, error]`.
 */
export function createClient<Schema, Error = never>(
  options?: ClientOptions<Error>,
): Client<Schema, Error> {
  const { error, ...defaults }: ClientOptions<unknown> | ClientOptions = options ?? {};
  const client = async (path: string, init: RuntimeOptions = {}) => {
    if (!error) return request(path, init, defaults);
    let response: Response;
    try {
      response = await request(path, init, defaults);
    } catch (thrown) {
      return [null, await error({ thrown })];
    }
    return response.ok ? [response, null] : [null, await error({ response })];
  };
  return client as unknown as Client<Schema, Error>;
}

export default createClient;
