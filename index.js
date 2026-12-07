class AutoCache {
  constructor({appdir, config, redis} = {}) {
    this.appdir = appdir;
    this.redis = redis;
    this.config = config?.get('autocache') || {};
    this.resolvers = new Map();
    this.pending = new Map();
  }

  use(resolver) {
    if (!resolver?.name || typeof resolver.build !== 'function') {
      throw new TypeError('Cache resolvers require a name and a build function');
    }
    if (this.resolvers.has(resolver.name)) throw Error(`Duplicate cache resolver: ${resolver.name}`);
    this.resolvers.set(resolver.name, resolver);
  }

  get(name, id) {
    const resolver = this.resolvers.get(name);
    if (!resolver) throw Error(`Unknown cache resolver: ${name}`);
    const service = this;
    return {get data() { return service.load(resolver, id); }};
  }

  async load(resolver, id) {
    const key = `backkit:autocache:${JSON.stringify([resolver.name, id])}`;
    if (this.pending.has(key)) return this.pending.get(key);
    const operation = (async () => {
      if (!this.redis) throw Error('autocache requires the redis service');
      const client = await this.redis.makeClient(this.config.database);
      try {
        const saved = await client.get(key);
        if (saved !== null) return JSON.parse(saved);
        const value = await resolver.build(id);
        const ttl = resolver.ttl ?? this.config.ttl ?? 300;
        if (!Number.isSafeInteger(ttl) || ttl <= 0) throw RangeError('Cache TTL must be a positive integer');
        await client.set(key, JSON.stringify(value), {expiration: {type: 'EX', value: ttl}});
        return value;
      } finally {
        if (client.isOpen) await client.close();
      }
    })();
    this.pending.set(key, operation);
    try {
      return await operation;
    } finally {
      this.pending.delete(key);
    }
  }

  async invalidate(name, id) {
    if (!this.redis) throw Error('autocache requires the redis service');
    const key = `backkit:autocache:${JSON.stringify([name, id])}`;
    const pending = this.pending.get(key);
    if (pending) await pending.catch(() => {});
    const client = await this.redis.makeClient(this.config.database);
    try {
      await client.del(key);
    } finally {
      if (client.isOpen) await client.close();
    }
  }

  async run() {
    const [, , command, name, id] = process.argv;
    if (command !== 'warm') throw Error('Usage: warm <resolver> [id]');
    if (id === '*') {
      const resolver = this.resolvers.get(name);
      if (typeof resolver?.getIds !== 'function') throw Error('Wildcard warmup requires getIds()');
      for await (const key of await resolver.getIds()) await this.get(name, key).data;
      return;
    }
    await this.get(name, id).data;
  }

  register() {
    return `${this.appdir}/res/autocache/*.js`;
  }
}
module.exports = AutoCache;
