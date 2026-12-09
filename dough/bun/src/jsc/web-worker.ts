"use on demand";
import { Buf, stripPrefixBytes } from "../../rust/buf.ts";
import { type Bytes, isSame, startsWithText } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { displayed } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import type { Aim } from "../../rust/pointers.ts";
import { EntryPointFailure, ThrownBundlerErrorError, runtimeHooks } from "../ahead.ts";
import { LOC_EMPTY, type Source } from "../ast/index.ts";
import type { Transpiler } from "../bundler/transpiler.ts";
import { findEntryPointByModulePath, findEntryPointBySourcePath, moduleKey, programOfExecutable } from "./compiled-program.ts";
import type { VirtualMachine } from "./virtual-machine.ts";
import { CowKind } from "../model/alloc/borrow.ts";
import { resolveEntryPoint } from "../model/bundler/transpiler.ts";
import { fromPortable } from "../paths/portable.ts";
import type { CompiledEntryPoint, CompiledProgram } from "../resolver/compiled-program.ts";
import type { Result } from "../resolver/result.ts";
import { resolve } from "../resolver/standalone-module-graph.ts";

/** Why `resolveEntryPointSpecifier` has no path. */
export const enum UnresolvedKind {
  Because,
  /** The transpiler's log has the resolver's error. */
  Logged,
}
export type Unresolved = { readonly kind: UnresolvedKind.Because; readonly value: string } | { readonly kind: UnresolvedKind.Logged };

/**
 * Resolve a worker entry-point specifier to a path the module loader can
 * consume. The returned slice is BORROWED — it aliases `str`, `dotSlash`, the
 * standalone module graph, or the resolver's arena; the caller must NOT
 * free it.
 */
export function resolveEntryPointSpecifier(parent: VirtualMachine, str: Bytes, dotSlash: Aim<Pinned<Buf> | null>): Bytes {
  // A `data:` URL is the module itself (the loader decodes it); it never names
  // a path, so it must not go through path resolution (long ones would fail
  // with ENAMETOOLONG there).
  if (startsWithText(str, "data:")) {
    // A URL that the program writes out is an entry point of a program compiled ahead of time.
    const entry = findEntryPointBySourcePath(str);
    return entry !== null && isSame(entry.sourcePath, str) ? moduleKey(entry) : str;
  }
  // A program compiled ahead of time whose build ran below the embedded root: a relative specifier names what lay in
  // that folder, as under `bun run`, before it names what the root holds.
  const resolver = parent.transpiler.resolver;
  const module = resolver.resolveEmbeddedEntryPointFromWorkingDirectory(str);
  if (module !== null) {
    const entry = findEntryPointByModulePath(module);
    if (entry !== null) return moduleKey(entry);
  }
  // In a `bun build --compile` executable, a relative specifier names an embedded entry point (relative to the
  // embedded root) before it names a file on disk, and an absolute one may be an embedded path in either syntax
  // (`new URL("./w.ts", import.meta.url)`).
  const graph = parent.standaloneModuleGraph;
  if (graph !== null) {
    const name = resolve(graph, graph.basePublicPathWithDefaultSuffix(), str);
    if (name !== null) return name;
  }
  // The file of the first entry point has the name of the executable, and its module the name of its source.
  const resolverModule = resolver.resolveEmbeddedEntryPoint(str);
  if (resolverModule !== null) {
    const entry = findEntryPointByModulePath(resolverModule);
    if (entry !== null) return moduleKey(entry);
  }
  // The disk does not answer to `a\b` for what the executable holds as `a/b`. A compiled program does as `bun run`.
  const parentGraph = parent.standaloneModuleGraph;
  if (parentGraph !== null) {
    const portable = fromPortable(str);
    if (portable.kind === CowKind.Owned) {
      const converted = portable.value;
      const file = resolve(parentGraph, parentGraph.basePublicPathWithDefaultSuffix(), converted.bytes());
      if (parentGraph.standaloneModuleGraphCompiledProgram() === null && file !== null) return file;
      if (
        file !== null ||
        resolver.resolveEmbeddedEntryPoint(converted.bytes()) !== null ||
        resolver.resolveEmbeddedEntryPointFromWorkingDirectory(converted.bytes()) !== null
      ) {
        throw new ThrownWebWorkerUnresolved({
          kind: UnresolvedKind.Because,
          value: "A backslash does not separate names on this platform",
        });
      }
    }
  }
  // Spec `bun.webcore.ObjectURLRegistry.isBlobURL(str)` — prefix `"blob:"`
  // AND `len >= specifier_len` (`"blob:".len + UUID.stringLength = 41`).
  // A short `"blob:foo"` must fall through to the resolver below, not enter
  // this arm and report "Blob URL is missing".
  if (str.length >= BLOB_SPECIFIER_LEN && startsWithText(str, "blob:")) {
    const hooks = runtimeHooks()!;
    if (hooks.hasBlobUrl(str.subarray(5))) {
      // A text that the program writes out is an entry point of a program compiled ahead of time.
      const program = programOfExecutable();
      if (program !== null) {
        const f = (program: Pinned<CompiledProgram>): CompiledEntryPoint | null => {
          const name = hooks.nameTextOfBlobUrl(str.subarray(5), parent);
          if (name === null) return null;
          return program.entryPointBySourcePath(name.bytes());
        };
        let entry: CompiledEntryPoint | null;
        entry = f(program);
        if (entry !== null) return moduleKey(entry);
      }
      return str;
    }
    throw new ThrownWebWorkerUnresolved({ kind: UnresolvedKind.Because, value: "Blob URL is missing" });
  }
  const transpiler: Transpiler | null = parent.transpiler;
  const log = transpiler.log!;
  const saidBefore = log.msgs.length;
  const logSaidBefore = log.errors;
  const resolved = caught((): Pinned<Result> => resolveEntryPoint(transpiler, str, dotSlash), ThrownBundlerErrorError);
  if (resolved instanceof ThrownBundlerErrorError) {
    const error = resolved.error;
    const standaloneModuleGraph = parent.standaloneModuleGraph;
    const belowRoot =
      standaloneModuleGraph !== null && programOfExecutable() !== null
        ? stripPrefixBytes(str, standaloneModuleGraph.basePublicPathWithDefaultSuffix())
        : null;
    if (belowRoot !== null) {
      const log = transpiler.log!;
      log.msgs.truncate(saidBefore);
      log.errors = logSaidBefore;
      log.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `${displayed(new EntryPointFailure(error, str))}. It isn't in this executable, which only runs code that was compiled into it. If it is a file of your project, pass ./${asUtf8(belowRoot)} to bun compile as another entry point.`,
      );
    }
    throw new ThrownWebWorkerUnresolved({ kind: UnresolvedKind.Logged });
  }
  const pathConst = resolved.pathConst();
  const entry = pathConst !== null ? findEntryPointBySourcePath(pathConst.text) : null;
  if (entry !== null) return moduleKey(entry);
  return resolved.pathConst()!.text;
}

const BLOB_SPECIFIER_LEN: usize = 41;

export class ThrownWebWorkerUnresolved {
  constructor(readonly error: Unresolved) {}
}
