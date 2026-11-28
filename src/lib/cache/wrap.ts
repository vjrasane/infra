import {
  currentHost,
  ModuleFn,
  ModuleExecOpts,
  ModuleResult,
} from "module-runner";
import { hashCall } from "./canonical.ts";
import { currentStore } from "./store.ts";
import { currentContext } from "../context.ts";

interface CacheOpts {
  cache?: boolean;
  refresh?: boolean;
}

type CachedModuleOpts = ModuleExecOpts & CacheOpts;

export type CachedModuleFn<TArgs, TReturn> = {} extends TArgs
  ? {
      (args?: TArgs, opts?: CachedModuleOpts): Promise<ModuleResult<TReturn>>;
      (
        name: string,
        args?: TArgs,
        opts?: CachedModuleOpts,
      ): Promise<ModuleResult<TReturn>>;
    }
  : {
      (args: TArgs, opts?: CachedModuleOpts): Promise<ModuleResult<TReturn>>;
      (
        name: string,
        args: TArgs,
        opts?: CachedModuleOpts,
      ): Promise<ModuleResult<TReturn>>;
    };

type Cached<T> =
  T extends ModuleFn<infer TArgs, infer TOut> ? CachedModuleFn<TArgs, TOut> : T;

const wrapOne = <TArgs, TOut>(
  id: string,
  fn: ModuleFn<TArgs, TOut>,
): CachedModuleFn<TArgs, TOut> => {
  const cached = async (...params: any[]) => {
    const [a, b, c] = params;
    const named = typeof a === "string";
    const name = named ? a : undefined;
    const args = (named ? b : a) as TArgs | undefined;
    const opts = (named ? c : b) as CachedModuleOpts | undefined;

    const ctx = currentContext();
    const { cache, refresh, ...forwarded } = opts ?? {};
    const isCached = cache !== false && ctx.cache !== false;
    const isRefreshed = !!refresh || !!ctx.refresh;

    const forwardedOpts =
      Object.keys(forwarded).length === 0 ? undefined : forwarded;

    const callFn = () =>
      named
        ? fn(name as string, args as TArgs, forwardedOpts)
        : fn(args as TArgs, forwardedOpts);

    const hash = hashCall(id, args, forwardedOpts);
    const host = currentHost();
    const result = await currentStore().run(host, hash, callFn, {
      cache: isCached,
      refresh: isRefreshed,
    });
    return result;
  };

  return cached as CachedModuleFn<TArgs, TOut>;
};

export function wrap<B extends Record<string, unknown>>(
  collection: string,
  barrel: B,
): { [K in keyof B]: Cached<B[K]> } {
  return Object.fromEntries(
    Object.entries(barrel).map(([key, value]) => [
      key,
      typeof value === "function"
        ? wrapOne(`${collection}.${key}`, value as ModuleFn<unknown, unknown>)
        : value,
    ]),
  ) as { [K in keyof B]: Cached<B[K]> };
}
