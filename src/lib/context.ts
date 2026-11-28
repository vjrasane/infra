import { AsyncLocalStorage } from "async_hooks";
import { Target } from "./inventory";
import { currentHost } from "module-runner";
import { currentStore, withStore } from "./cache/store.ts";

type Context = {
  filter: (target: Target) => boolean;
  handlers: Array<() => Promise<unknown>>;
  refresh?: boolean;
  cache?: boolean;
};

const storage = new AsyncLocalStorage<Context>();

const defaultContext: Context = { filter: () => true, handlers: [] };

export function currentContext(): Context {
  const ctx = storage.getStore();
  if (ctx) return ctx;
  return defaultContext;
}

function registerHandler(fn: () => Promise<unknown>) {
  const ctx = currentContext();
  const host = currentHost();
  ctx.handlers.push(() => withContext({ cache: false }, () => host.run(fn)));
}

interface WithChanged {
  changed: boolean;
}

export const register =
  (fn: () => Promise<unknown>) => (changed?: WithChanged | boolean) => {
    if (typeof changed === "boolean" && !changed) return;
    if (typeof changed === "object" && !changed.changed) return;
    registerHandler(fn);
  };

interface Handlers {
  run(): Promise<unknown>;
}

export function handlers(): Handlers {
  return {
    run: () => Promise.all(currentContext().handlers.map((h) => h())),
  };
}

export function withContext<T>(
  ctx: Partial<Context>,
  fn: () => Promise<T>,
): Promise<T> {
  const p = currentContext();
  return storage.run({ ...p, ...ctx }, fn);
}
