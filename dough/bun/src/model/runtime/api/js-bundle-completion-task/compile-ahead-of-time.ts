"use on demand";
import { pinned } from "../../../../../rust/vec.ts";
import {
  BundlerErrorErrorKind as ErrorKind,
  ThrownBundlerErrorError,
  finishCompilation as apiCompileAheadOfTimeFinishCompilation,
} from "../../../../ahead.ts";
import type { Log } from "../../../../ast/index.ts";
import type { BuildResult } from "../../../../bundler/bundle-v2.ts";
import { LocalKey } from "../../../std/thread/local.ts";
import type { CompiledExecutable } from "../../../../runtime/api/compile-ahead-of-time.ts";
import type { Config } from "../../../../runtime/api/jsbundler.ts";
import type { ThrownCompileError } from "../../../../standalone-graph/standalone-module-graph.ts";

let DONE_HERE: PerThread<Pinned<LocalKey<Pinned<BuildResult> | null>> | null> = null;
export function DONE(): Pinned<LocalKey<Pinned<BuildResult> | null>> {
  return (DONE_HERE ??= pinned(new LocalKey<Pinned<BuildResult> | null>(__RUST_STD_INTERNAL_INIT())));
}

function __RUST_STD_INTERNAL_INIT(): Pinned<BuildResult> | null {
  return null;
}

/** There is no bundle to go on with. */
export function finishCompilation(config: Pinned<Config>, compiled: CompiledExecutable | ThrownCompileError, log: Log): BuildResult {
  "use inline";
  const self = DONE();
  self.value = apiCompileAheadOfTimeFinishCompilation(config, compiled, log);
  throw new ThrownBundlerErrorError({ kind: ErrorKind.BuildFailed });
}
