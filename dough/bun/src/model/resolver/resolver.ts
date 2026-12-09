"use on demand";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { doubtResolutions } from "../../../rust/system.ts";
import { pinned } from "../../../rust/vec.ts";
import { type ImportKind, importKindIsEntryPoint } from "../../ast/index.ts";
import { SideEffects } from "../../ast/loader.ts";
import { targetIsBun } from "../../ast/target.ts";
import { FD_INVALID } from "../../bun-core/util.ts";
import { ModuleType } from "../../options-types/bundle-enums.ts";
import { GlobalCache } from "../../options-types/global-cache.ts";
import { Pragma } from "../../options-types/jsx.ts";
import { Path } from "../../paths/index.ts";
import type { RealFS } from "../../resolver/index.ts";
import { Resolver } from "../../resolver/resolver.ts";
import { PathPair, RESULT_FLAGS_IS_EXTERNAL, Result, type ResultUnion, ResultUnionKind } from "../../resolver/result.ts";

export function bustDirCacheIn(fs: Pinned<RealFS>, path: Bytes): boolean {
  "use inline";
  doubtResolutions();
  return Resolver.bustDirCacheIn(fs, path);
}

/** The library of Dough comes with the runtime. It is not installed. */
export function resolveAndAutoInstall(it: Resolver, from: Bytes, name: Bytes, kind: ImportKind, cache: GlobalCache): ResultUnion {
  if (!isText(name, "dough")) return it.resolveAndAutoInstall(from, name, kind, cache);
  const found = it.resolveAndAutoInstall(from, name, kind, GlobalCache.disable);
  if (found.kind === ResultUnionKind.NotFound && targetIsBun(it.opts.target) && !importKindIsEntryPoint(kind)) {
    const pathPair = pinned(new PathPair(Path.init(name), null));
    return {
      kind: ResultUnionKind.Success,
      value: new Result(
        pathPair.moved(),
        /* jsx */ Pragma.default().moved(),
        /* packageJson */ null,
        SideEffects.HasSideEffects,
        ModuleType.Unknown,
        /* dirnameFd */ FD_INVALID,
        /* fileFd */ FD_INVALID,
        RESULT_FLAGS_IS_EXTERNAL,
      ),
    };
  }
  return found;
}
