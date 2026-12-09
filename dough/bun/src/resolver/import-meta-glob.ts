"use on demand";
import { Buf, concat } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, startsWithText } from "../../rust/bytes.ts";
import { lastPositionFrom, positionFrom } from "../../rust/lists.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { ch } from "dough";
import { splitOnceChar } from "../bun-core/string/immutable.ts";
import { ImportMetaGlobHost } from "../js-parser/lower/import-meta-glob.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { init } from "../model/core/util.ts";
import { isSep, withoutLeadingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { toPortable } from "../paths/portable.ts";
import type { DirInfo } from "./dir-info.ts";
import { ESModule, Status } from "./package-json.ts";
import { type Resolver, TSConfigRefKind } from "./resolver.ts";
import type { TSConfigJSON } from "./tsconfig-json.ts";

export function resolverImportMetaGlobHost(this_: Resolver | null): ImportMetaGlobHost {
  return ImportMetaGlobHost.new(this_, resolveAlias);
}

function resolveAlias(resolver: unknown, importerDir: Bytes, glob: Bytes): [Pinned<Buf>, Pinned<Buf>] | null {
  return resolverImportMetaGlobAlias((resolver as Resolver | null)!, importerDir, glob);
}

/** Resolves a pattern like `@/pages/*.tsx` or `#pages/*.tsx`, in the same order as an import path. */
function resolverImportMetaGlobAlias(self: Resolver, importerDir: Bytes, glob: Bytes): [Pinned<Buf>, Pinned<Buf>] | null {
  const dirInfo = self.readDirInfoIgnoreError(importerDir);
  if (dirInfo === null) return null;
  const tsconfig = self.enclosingTsconfigJson(dirInfo.get<Pinned<DirInfo>>());
  if (tsconfig !== null) {
    const x = tsconfig.kind === TSConfigRefKind.OfDirectory ? tsconfig.value : tsconfig.value;
    const found = resolverImportMetaGlobInTsconfigPaths(self, x, glob);
    if (found !== null) return found;
  }
  if (startsWithText(glob, "#")) {
    const found = resolverImportMetaGlobInPackageImports(self, dirInfo.get<Pinned<DirInfo>>(), glob);
    if (found !== null) return found;
  }
  if (tsconfig === null) return null;
  const x = tsconfig.kind === TSConfigRefKind.OfDirectory ? tsconfig.value : tsconfig.value;
  if (x.hasBaseUrl()) {
    const tsconfigX = tsconfig.kind === TSConfigRefKind.OfDirectory ? tsconfig.value : tsconfig.value;
    return [Buf.of(tsconfigX.baseUrl), Buf.of(glob)];
  }
  return null;
}

/** Like Vite, only uses the first substitution. */
function resolverImportMetaGlobInTsconfigPaths(
  self: Resolver,
  tsconfig: Pinned<TSConfigJSON>,
  glob: Bytes,
): [Pinned<Buf>, Pinned<Buf>] | null {
  const paths = tsconfig.paths;
  const all = paths.getKeys();
  const exact = positionFrom(0, all.length, i => isSame(all[i], glob));
  let originalPaths: Lasting<Bytes[]>;
  let matchedText: Bytes;
  if (exact !== null) {
    originalPaths = paths.getValues<Pinned<Vec<Bytes>>, Vec<Pinned<Vec<Bytes>>>, Pinned<Vec<Bytes>>>()[exact].all();
    matchedText = NOTHING;
  } else {
    const wildcard = tsconfig.matchPathsWildcard(glob);
    if (wildcard === null) return null;
    originalPaths = wildcard.originalPaths;
    matchedText = glob.subarray(wildcard.prefix.length, glob.length - wildcard.suffix.length);
  }
  const originalPath = originalPaths.find(item => !self.isTypeOnlyTsconfigPath(item)) ?? null;
  if (originalPath === null) return null;
  const [before, after] = splitOnceChar(originalPath, ch("*")) ?? [originalPath, NOTHING];
  const lastPosition = lastPositionFrom(0, before.length, i => isSep(before[i]));
  const nameStart = lastPosition !== null ? lastPosition + 1 : 0;
  const dir = pinned(GenericPath.resolve([tsconfig.absBaseUrlForPaths(), before.subarray(0, nameStart)]));
  return [Buf.of(dir.asSlice()), concat(before.subarray(nameStart), matchedText, after)];
}

function resolverImportMetaGlobInPackageImports(self: Resolver, dirInfo: Pinned<DirInfo>, glob: Bytes): [Pinned<Buf>, Pinned<Buf>] | null {
  // Hides the glob's escapes while resolving, so that only the separators become `/`.
  const packageJson = dirInfo.packageJsonForModuleType;
  if (packageJson === null) return null;
  const from = ch("\\") as u8;
  const to = ESCAPE;
  const specifier = pinned(new Buf());
  specifier.reserve(glob.length);
  for (const item of glob) specifier.push(item === from ? to : item);
  const room = pinned(new ESModule(null, self.opts.conditions.import_, init()));
  const imports = packageJson.imports;
  if (imports === null) return null;
  const resolution = pinned(room.resolveImports(specifier.bytes(), imports.root));
  const status = resolution.status;
  if (status === Status.Exact || status === Status.ExactEndsWithStar || status === Status.Inexact) {
    const bytes = cowDeref_U8s(toPortable(resolution.path));
    const from2 = ESCAPE as u8;
    const to = ch("\\");
    const path = pinned(new Buf());
    path.reserve(bytes.length);
    for (const byte of bytes) path.push(byte === from2 ? to : byte);
    return [Buf.of(packageJson.source.path.getName().dir), Buf.of(withoutLeadingSep(path.bytes()))];
  }
  return null;
}

const ESCAPE: u8 = 1;
