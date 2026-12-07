const assert = require('node:assert/strict');
const test = require('node:test');
const AutoCache = require('..');

test('concurrent misses share a resolver and invalidation refreshes the value', async () => {
  const values = new Map();
  const client = {get: async key => values.get(key) ?? null,
    set: async (key, value) => values.set(key, value), del: async key => values.delete(key)};
  const cache = new AutoCache({redis: {makeClient: async () => client}});
  let calls = 0;
  cache.use({name: 'counter', build: async () => ++calls});
  assert.deepEqual(await Promise.all([cache.get('counter').data, cache.get('counter').data]), [1, 1]);
  await cache.invalidate('counter');
  assert.equal(await cache.get('counter').data, 2);
});
