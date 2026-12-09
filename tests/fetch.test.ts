import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@opentyped/oapi-fetch';
import type { Failure, Fetch, Middleware } from '@opentyped/oapi-fetch';

// Without a schema only a wide string path is accepted.
const todos: string = '/todos';

test('middleware runs outermost first around the final request', async () => {
  const calls: string[] = [];
  const fetch: Fetch = async (url, init) => {
    calls.push(`fetch ${init?.method} ${url} ${new Headers(init?.headers).get('x-id')}`);
    return new Response(null, { status: 404 });
  };
  const tag =
    (name: string): Middleware =>
    async (request, next) => {
      calls.push(`request ${name} ${request.init.method} ${request.url}`);
      const headers = new Headers(request.init.headers);
      headers.set('x-id', [headers.get('x-id'), name].filter(Boolean).join(','));
      const response = await next({ ...request, init: { ...request.init, headers } });
      calls.push(`response ${name} ${response.status}`);
      return new Response(null, { status: response.status + 1 });
    };
  const client = createClient<unknown>({
    baseUrl: 'https://api.test',
    fetch,
    middlewares: [tag('a'), tag('b')],
  });

  const response = await client(todos, { method: 'post', query: { done: true } });

  assert.equal(response.status, 406);
  assert.deepEqual(calls, [
    'request a POST https://api.test/todos?done=true',
    'request b POST https://api.test/todos?done=true',
    'fetch POST https://api.test/todos?done=true a,b',
    'response b 404',
    'response a 405',
  ]);
});

test('middleware can answer without calling next', async () => {
  const fetch: Fetch = async () => assert.fail('fetch must not run');
  const client = createClient<unknown>({
    fetch,
    middlewares: [async () => Response.json({ cached: true })],
  });

  assert.deepEqual(await (await client(todos)).json(), { cached: true });
});

test('middleware can retry by calling next again', async () => {
  let attempts = 0;
  const fetch: Fetch = async () => new Response(null, { status: ++attempts < 3 ? 503 : 200 });
  const retry: Middleware = async (request, next) => {
    let response = await next(request);
    while (response.status === 503) response = await next(request);
    return response;
  };
  const client = createClient<unknown>({ fetch, middlewares: [retry] });

  assert.equal((await client(todos)).status, 200);
  assert.equal(attempts, 3);
});

test('without an error builder the client returns the Response and rejects on failure', async () => {
  const missing = createClient<unknown>({ fetch: async () => new Response(null, { status: 404 }) });
  assert.equal((await missing(todos)).status, 404);

  const offline = createClient<unknown>({
    fetch: async () => {
      throw new TypeError('fetch failed');
    },
  });
  await assert.rejects(offline(todos), /fetch failed/);
});

test('a client with an error builder resolves [response, error] and never rejects', async () => {
  class AppError {
    readonly reason: string;
    constructor(reason: string) {
      this.reason = reason;
    }
  }
  const fetch: Fetch = async (url) => {
    if (url.endsWith('/offline')) throw new TypeError('fetch failed');
    if (url.endsWith('/missing'))
      return Response.json({ message: 'todo not found' }, { status: 404 });
    return Response.json({ id: 1 });
  };
  const options = {
    fetch,
    async error(failure: Failure) {
      return 'response' in failure
        ? new AppError((await failure.response.json()).message)
        : new AppError(String(failure.thrown));
    },
  };
  const client = createClient<unknown, AppError>(options);

  const [response, error] = await client('/todos/1' as string);
  assert.equal(error, null);
  assert.deepEqual(await response?.json(), { id: 1 });
  assert.deepEqual(await client('/missing' as string), [null, new AppError('todo not found')]);
  assert.deepEqual(await client('/offline' as string), [
    null,
    new AppError('TypeError: fetch failed'),
  ]);

  const throwing = createClient<unknown, AppError>({
    ...options,
    middlewares: [
      async () => {
        throw new Error('signed out');
      },
    ],
  });
  assert.deepEqual(await throwing(todos), [null, new AppError('Error: signed out')]);
});
