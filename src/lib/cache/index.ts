import * as rawBuiltin from "module-runner/builtin";
import * as rawDocker from "../../community/docker";
import * as rawPosix from "../../ansible/posix";
import { wrap } from "./wrap.ts";

export const builtin = wrap("builtin", rawBuiltin);
export const posix = wrap("posix", rawPosix);
export const docker = wrap("community.docker", rawDocker);

export { wrap } from "./wrap.ts";
export { currentStore, withStore, Storage, FileCache } from "./store.ts";
