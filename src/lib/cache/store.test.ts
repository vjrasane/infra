import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, test } from "vitest";
import { HostRef, ModuleResult } from "module-runner";
import { FileCache, Storage } from "./store.ts";

const host = { id: Symbol("h"), name: "h" } as unknown as HostRef;

const ran = (out: Record<string, unknown> = {}): ModuleResult<unknown> => ({
  status: "ok",
  changed: true,
  failed: false,
  skipped: false,
  invocation: {},
  ...out,
});

const failedResult = (): ModuleResult<unknown> => ({
  status: "failed",
  changed: false,
  failed: true,
  skipped: false,
  invocation: {},
});

const backend = () => {
  const data = new Map<string, ModuleResult<unknown>>();
  const gets: string[] = [];
  const sets: ModuleResult<unknown>[] = [];
  return {
    gets,
    sets,
    seed: (hash: string, value: ModuleResult<unknown>) => data.set(hash, value),
    get: async (_host: HostRef, hash: string) => {
      gets.push(hash);
      return data.get(hash);
    },
    set: async (_host: HostRef, hash: string, entry: ModuleResult<unknown>) => {
      sets.push(entry);
      data.set(hash, entry);
    },
  };
};

const dirs: string[] = [];

const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(path.join(tmpdir(), "cache-store-"));
  dirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

test("dedupes concurrent and sequential calls on the same hash", async () => {
  let n = 0;
  const fn = async () => ran({ n: ++n });
  const store = new Storage([]);
  await Promise.all([store.run(host, "h", fn), store.run(host, "h", fn)]);
  await store.run(host, "h", fn);
  expect(n).toBe(1);
});

test("distinct hashes run separately", async () => {
  let n = 0;
  const fn = async () => ran({ n: ++n });
  const store = new Storage([]);
  await store.run(host, "a", fn);
  await store.run(host, "b", fn);
  expect(n).toBe(2);
});

test("writes successful results to the backend", async () => {
  const be = backend();
  await new Storage([be]).run(host, "h", async () => ran({ out: 1 }));
  expect(be.sets).toHaveLength(1);
});

test("does not persist failed results", async () => {
  const be = backend();
  await new Storage([be]).run(host, "h", async () => failedResult());
  expect(be.sets).toHaveLength(0);
});

test("a backend hit skips the computation", async () => {
  const be = backend();
  be.seed("h", ran({ out: 7 }));
  let called = false;
  const res = await new Storage([be]).run(host, "h", async () => {
    called = true;
    return ran();
  });
  expect(called).toBe(false);
  expect(res).toMatchObject({ out: 7 });
});

test("refresh skips the read but still writes through", async () => {
  const be = backend();
  be.seed("h", ran({ out: "stale" }));
  const res = await new Storage([be]).run(
    host,
    "h",
    async () => ran({ out: "fresh" }),
    { refresh: true },
  );
  expect(be.gets).toHaveLength(0);
  expect(be.sets).toHaveLength(1);
  expect(res).toMatchObject({ out: "fresh" });
});

test("cache:false bypasses the backend entirely", async () => {
  const be = backend();
  be.seed("h", ran({ out: "cached" }));
  let called = false;
  const res = await new Storage([be]).run(
    host,
    "h",
    async () => {
      called = true;
      return ran({ out: "fresh" });
    },
    { cache: false },
  );
  expect(be.gets).toHaveLength(0);
  expect(be.sets).toHaveLength(0);
  expect(called).toBe(true);
  expect(res).toMatchObject({ out: "fresh" });
});

test("refresh forces one rerun past a normal memo, then dedupes", async () => {
  let n = 0;
  const fn = async () => ran({ n: ++n });
  const store = new Storage([]);
  await store.run(host, "h", fn);
  await store.run(host, "h", fn);
  await store.run(host, "h", fn, { refresh: true });
  await store.run(host, "h", fn, { refresh: true });
  await store.run(host, "h", fn);
  expect(n).toBe(2);
});

test("FileCache round-trips an entry through disk", async () => {
  const file = path.join(await tempDir(), "cache.json");
  await new FileCache(file).set(host, "h", ran({ out: 1 }));
  expect(await new FileCache(file).get(host, "h")).toMatchObject({ out: 1 });
});

test("FileCache reads a missing file as empty", async () => {
  const file = path.join(await tempDir(), "cache.json");
  expect(await new FileCache(file).get(host, "h")).toBeUndefined();
});

test("FileCache reads corrupt json as empty", async () => {
  const file = path.join(await tempDir(), "cache.json");
  await writeFile(file, "{");
  expect(await new FileCache(file).get(host, "h")).toBeUndefined();
});

test("FileCache persists to disk as nested host/hash json", async () => {
  const file = path.join(await tempDir(), "cache.json");
  await new FileCache(file).set(host, "h", ran({ out: 1 }));
  const raw = JSON.parse(await readFile(file, "utf8"));
  expect(raw).toMatchObject({ h: { h: { out: 1 } } });
});
