import { AsyncLocalStorage } from "async_hooks";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { HostRef, ModuleResult } from "module-runner";

type CacheJsonData<T> = Record<string, Record<string, T>>;

class CacheData<T> {
  private _data: Map<string, Map<string, T>> = new Map();

  constructor(data: CacheJsonData<T> = {}) {
    for (const [host, hostData] of Object.entries(data)) {
      for (const [hash, modData] of Object.entries(hostData)) {
        this.getHostRuns(host).set(hash, modData);
      }
    }
  }

  get data(): CacheJsonData<T> {
    return Object.fromEntries(
      Array.from(this._data, ([h, v]) => [h, Object.fromEntries(v)]),
    );
  }

  protected getHostRuns = (host: string): Map<string, T> => {
    if (!this._data.has(host)) {
      this._data.set(host, new Map());
    }
    return this._data.get(host)!;
  };

  get = (host: HostRef, hash: string): T | undefined => {
    return this.getHostRuns(host.name).get(hash);
  };

  set = (host: HostRef, hash: string, entry: T): void => {
    this.getHostRuns(host.name).set(hash, entry);
  };
}

interface CacheBackend {
  get: (
    host: HostRef,
    hash: string,
  ) => Promise<ModuleResult<unknown> | undefined>;
  set: <TOut>(
    host: HostRef,
    hash: string,
    entry: ModuleResult<TOut>,
  ) => Promise<void>;
}

let tmpSeq = 0;

export class FileCache implements CacheBackend {
  private _data?: Promise<CacheData<ModuleResult<unknown>>>;
  private flushing: Promise<void> = Promise.resolve();

  constructor(public readonly file: string) {}

  get stored(): Promise<CacheData<ModuleResult<unknown>>> {
    if (!this._data) {
      this._data = this.load();
    }
    return this._data;
  }

  private load = async () => {
    try {
      const raw = await readFile(this.file, "utf8");
      const data = JSON.parse(raw) as CacheJsonData<ModuleResult<unknown>>;
      return new CacheData<ModuleResult<unknown>>(data);
    } catch {
      return new CacheData<ModuleResult<unknown>>();
    }
  };

  get = async (
    host: HostRef,
    hash: string,
  ): Promise<ModuleResult<unknown> | undefined> => {
    const cache = await this.stored;
    return cache.get(host, hash);
  };

  set = async <TOut>(
    host: HostRef,
    hash: string,
    entry: ModuleResult<TOut>,
  ): Promise<void> => {
    const cache = await this.stored;
    cache.set(host, hash, entry);
    await this.flush();
  };

  private flush = (): Promise<void> => {
    this.flushing = this.flushing.then(this.write);
    return this.flushing;
  };

  private write = async (): Promise<void> => {
    try {
      const cache = await this.stored;
      await mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.${tmpSeq++}.tmp`;
      await writeFile(tmp, JSON.stringify(cache.data, null, 2));
      await rename(tmp, this.file);
    } catch {}
  };
}

type ModuleResultFn<TOut> = () => Promise<ModuleResult<TOut>>;

const runWithCaches = async <TOut>(
  caches: CacheBackend[],
  host: HostRef,
  hash: string,
  fn: ModuleResultFn<TOut>,
  refresh: boolean,
): Promise<ModuleResult<TOut>> => {
  const [cache, ...rest] = caches;
  if (!cache) return fn();
  if (!refresh) {
    const hit = await cache.get(host, hash);
    if (hit)
      return {
        ...hit,
        changed: false,
        skipped: false,
        status: "ok",
      } as ModuleResult<TOut>;
  }
  const res = await runWithCaches(rest, host, hash, fn, refresh);
  if (!res.failed && !res.skipped) await cache.set(host, hash, res);
  return res;
};

export class Storage {
  private memo = new CacheData<{
    promise: Promise<ModuleResult<unknown>>;
    refreshed: boolean;
  }>();

  constructor(private caches: CacheBackend[]) {}

  run = <TOut>(
    host: HostRef,
    hash: string,
    fn: ModuleResultFn<TOut>,
    opts: {
      cache?: boolean;
      refresh?: boolean;
    } = {},
  ): Promise<ModuleResult<TOut>> => {
    const { cache = true, refresh = false } = opts;
    const memoized = this.getMemoized(host, hash, refresh);
    if (memoized) return memoized;
    const caches = cache ? this.caches : [];
    const promise = runWithCaches(caches, host, hash, fn, refresh);
    this.memo.set(host, hash, { promise, refreshed: refresh });
    return promise;
  };

  private getMemoized = (
    host: HostRef,
    hash: string,
    refresh: boolean,
  ): Promise<ModuleResult<unknown>> | undefined => {
    const memoized = this.memo.get(host, hash);
    if (!memoized) return;
    if (memoized.refreshed) return memoized.promise;
    if (!refresh) return memoized.promise;
    return;
  };
}

const storage = new AsyncLocalStorage<Storage>();

const defaultCacheFile = path.join(process.cwd(), "cache.json");

const defaultCache = new Storage([new FileCache(defaultCacheFile)]);

export const currentStore = (): Storage => storage.getStore() ?? defaultCache;

export const withStore = <T>(
  store: Storage,
  fn: () => Promise<T>,
): Promise<T> => storage.run(store, fn);
