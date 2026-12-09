"use on demand";
"use among threads";
import { concat, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isText } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import { ErrorKind as AstErrorErrorKind } from "../ast/error.ts";
import {
  FLAGS_HANDLES_IMPORT_ERRORS,
  FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS,
  FLAGS_IS_UNUSED,
  FLAGS_WAS_UNRESOLVED,
  type ImportRecord,
  Tag,
} from "../ast/import-record.ts";
import { ImportKind, type Log, type Source, importKindIsCommonJs } from "../ast/index.ts";
import { Loader } from "../ast/loader.ts";
import { Target } from "../ast/target.ts";
import { SEP, u8sCopyInto } from "../bun-alloc/index.ts";
import { immutableConcat, immutableStartsWith } from "../bun-core/string/immutable.ts";
import type { Fd } from "../bun-core/util.ts";
import { ErrorKind as BundlerErrorErrorKind, ThrownBundlerErrorError, viaResolverError, viaSysError } from "./error.ts";
import { type BundleOptions, ImportPathFormat, isNodeBuiltin } from "./options.ts";
import type { ParseResult } from "./transpiler.ts";
import {
  type AutoHashContext,
  type HashMap,
  type OfAutoHashContext22,
  autoHashContextCtxEql_U64,
  autoHashContextCtxHash_U64,
} from "../collections/zig-hash-map.ts";
import { type BSSStringList, bssStringListInit, bssStringListPtrAppend } from "../model/alloc.ts";
import type { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import { LazyLock } from "../model/std/sync/lazy-lock.ts";
import { borrow } from "../model/sys/file.ts";
import { Path, isPackagePath } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { Alias as ResolveBuiltinsHardcodedModuleAlias } from "../resolve-builtins/hardcoded-module.ts";
import { ModKey } from "../resolver/fs.ts";
import { FileSystem } from "../resolver/index.ts";
import type { Result } from "../resolver/result.ts";
import type { File } from "../sys/file.ts";
import { OPEN_FLAGS_READ_ONLY, openFile } from "../sys/index.ts";
import type { URL } from "../url/index.ts";
import { hash } from "../wyhash/index.ts";

export class Linker implements Value {
  constructor(public log: Log | null) {}

  become(this: Pinned<Linker>, other: Linker): void {
    this.log = other.log;
  }

  moved(): Linker {
    return new Linker(this.log);
  }

  /**
   * Exclusive borrow of the owning `Transpiler.log`.
   *
   * SAFETY: `this.log` is the `*mut Log` copied from `Transpiler.log` in
   * `configure_linker*` / `setLog`. Callers borrow `&mut this.linker`
   * field-disjointly from `Transpiler.log`, and no callee reached from a
   * `Linker` method re-derives a borrow of `*self.log`, so the `&mut`
   * returned here is exclusive for its lifetime. Never null.
   */
  logMut(this: Pinned<Linker>): Log {
    return this.log!;
  }

  static init(log: Log | null): Linker {
    "use inline";
    // The `LazyLock` accessor initializes `relative_paths_list` lazily on
    // first `intern_path()` / `relative_paths_list()` call, so no eager
    // poke is needed (it would be startup overhead for non-bundling code paths).
    return new Linker(log);
  }

  getModKey(this: Pinned<Linker>, filePath: Pinned<Path>, fd: Fd | null): ModKey {
    let owned: Pinned<File> | null;
    // Borrow the cached fd; own the freshly-opened one.
    let rawFd: Fd;
    if (fd !== null) {
      owned = null;
      rawFd = fd;
    } else {
      const f: Pinned<File> = viaSysError(() => openFile(filePath.text, OPEN_FLAGS_READ_ONLY));
      const raw = f.handle;
      owned = f;
      rawFd = raw;
    }
    const file = borrow(rawFd);
    FileSystem.setMaxFd(file.handle);
    // spec called `Fs.FileSystem.RealFS.ModKey.generate(&this.fs.fs,
    // path, file)`; both leading args are unread (fs.rs:1386). The inline
    // `RealFS` and the full-port
    // `fs_full::RealFS` are distinct types, so route through the
    // RealFS-agnostic `fromFile` wrapper added alongside the `ModKey`
    // re-export.
    return viaResolverError(() => ModKey.fromFile(file));
  }

  getHashedFilename(this: Pinned<Linker>, filePath: Pinned<Path>, fd: Fd | null): Bytes {
    const modkey = this.getModKey(filePath, fd);
    const hashNameBuf = zeros(1024);
    return dupe(viaResolverError(() => modkey.hashName(filePath.text, hashNameBuf)));
  }

  /**
   * This modifies the Ast in-place! It rewrites the import records of builtins
   * and of the runtime.
   *
   * `importPathFormat` is a runtime arg rather than a const generic —
   * `options::ImportPathFormat` doesn't derive `ConstParamTy`, and the
   * crate doesn't enable `adt_const_params`.
   */
  link<IS_BUN extends Exact<boolean>>(
    this: Pinned<Linker>,
    options: BundleOptions,
    filePath: Pinned<Path>,
    result: Pinned<ParseResult>,
    origin: Pinned<URL>,
    importPathFormat: ImportPathFormat,
    isBun: IS_BUN,
  ): void {
    const { target, rewriteJestForTests } = options;
    const sourceDir = filePath.sourceDir();
    const loader = result.loader;
    if (loader === Loader.Jsx || loader === Loader.Js || loader === Loader.Ts || loader === Loader.Tsx) {
      const source = result.source;
      for (const importRecord of result.ast.importRecords.all()) {
        if ((importRecord.flags & FLAGS_IS_UNUSED) !== 0) continue;
        if (isText(importRecord.path.namespace, "runtime")) {
          const self = pinned(GenericPath.relative(sourceDir, RUNTIME_SOURCE_PATH));
          const relativeName = self.asSlice();
          let path: Pinned<Path>;
          switch (importPathFormat) {
            case ImportPathFormat.AbsoluteUrl:
              path = Path.initWithNamespace(dupe(concat(origin.origin, letters("/bun:wrap")).bytes()), letters("bun"));
              break;
            case ImportPathFormat.AbsolutePath:
              path = Path.initWithPretty(RUNTIME_SOURCE_PATH, dupe(relativeName));
              break;
            case ImportPathFormat.Relative: {
              const text =
                relativeName.length > 1 && !(relativeName[0] === SEP || relativeName[0] === ch("."))
                  ? dupe(immutableConcat([letters("./"), relativeName]))
                  : dupe(relativeName);
              path = Path.initWithPretty(text, text);
              break;
            }
            default:
              unreachable();
          }
          importRecord.path.become(path);
          continue;
        }
        if (isBun) {
          const replacement = hardcodedModuleGet(importRecord.path.text, target, rewriteJestForTests);
          if (replacement !== null) {
            if (replacement.tag === Tag.Builtin && importKindIsCommonJs(importRecord.kind)) continue;
            // The `module.import` tracing channel publishes it as it is written.
            if (replacement.nodeBuiltin && importRecord.kind === ImportKind.Dynamic) continue;
            importRecord.path.text = replacement.path;
            importRecord.tag = replacement.tag;
            importRecord.flags = (importRecord.flags | FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS) >>> 0;
            continue;
          }
          if (immutableStartsWith(importRecord.path.text, letters("node:"))) {
            // if a module is not found here, it is not found at
            // all so we can just disable it
            if (Linker.whenModuleNotFound(this.logMut(), target, importRecord, source, isBun)) {
              throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ResolveMessage });
            }
            continue;
          }
          const builtin = ResolveBuiltinsHardcodedModuleAlias.bunPrefixedBuiltin(importRecord.path.text);
          if (builtin !== null) importRecord.path.become(Path.init(builtin));
        }
      }
    }
  }

  static whenModuleNotFound<IS_BUN extends Exact<boolean>>(
    log: Log,
    target: Target,
    importRecord: Pinned<ImportRecord>,
    source: Pinned<Source>,
    isBun: IS_BUN,
  ): boolean {
    if ((importRecord.flags & FLAGS_HANDLES_IMPORT_ERRORS) !== 0) {
      importRecord.path.isDisabled = true;
      importRecord.flags = (importRecord.flags | FLAGS_WAS_UNRESOLVED) >>> 0;
      return false;
    }
    if (isBun) {
      // make these happen at runtime
      if (
        importRecord.kind === ImportKind.Require ||
        (importRecord.kind as ImportKind) === ImportKind.RequireResolve ||
        (importRecord.kind as ImportKind) === ImportKind.Dynamic
      )
        return false;
    }
    if (importRecord.path.text.length !== 0 && isPackagePath(importRecord.path.text)) {
      if (target === Target.Browser && isNodeBuiltin(importRecord.path.text)) {
        log.addResolveError(
          source,
          importRecord.range,
          `Could not resolve: "${asUtf8(importRecord.path.text)}". Try setting --target="node"`,
          importRecord.path.text,
          importRecord.kind,
          { kind: AstErrorErrorKind.ModuleNotFound },
        );
      } else {
        log.addResolveError(
          source,
          importRecord.range,
          `Could not resolve: "${asUtf8(importRecord.path.text)}". Maybe you need to "bun install"?`,
          importRecord.path.text,
          importRecord.kind,
          { kind: AstErrorErrorKind.ModuleNotFound },
        );
      }
    } else {
      log.addResolveError(
        source,
        importRecord.range,
        `Could not resolve: "${asUtf8(importRecord.path.text)}"`,
        importRecord.path.text,
        importRecord.kind,
        { kind: AstErrorErrorKind.ModuleNotFound },
      );
    }
    return true;
  }

  static resolveResultHashKey(resolveResult: Pinned<Result>): u64 {
    const path = resolveResult.pathConst()!;
    const topLevelDir = FileSystem.get().topLevelDir();
    let hashKey = path.text;
    // Shorter hash key is faster to hash
    if (immutableStartsWith(path.text, topLevelDir)) hashKey = path.text.subarray(topLevelDir.length);
    return hash(hashKey);
  }

  static enqueueResolveResult(
    resolveResults: Pinned<HashMap<u64, true, AutoHashContext, typeof OfAutoHashContext22>>,
    resolveQueue: Pinned<VecDeque<Pinned<Result>>>,
    resolveResult: Pinned<Result>,
  ): boolean {
    "use inline";
    const hashKey = Linker.resolveResultHashKey(resolveResult);
    // `foundExisting` is whether the key was already present.
    const foundExisting = resolveResults.containsKey(hashKey, autoHashContextCtxHash_U64);
    if (!foundExisting) {
      resolveResults.insertTrue(hashKey, true, autoHashContextCtxEql_U64);
      resolveQueue.all.push(resolveResult);
    }
    return !foundExisting;
  }
}

const RUNTIME_SOURCE_PATH: Bytes = bytesOf("bun:wrap");

const RELATIVE_PATHS_LIST: Pinned<
  LazyLock<
    Pinned<BSSStringList<1024, 129>> | null,
    Pinned<BSSStringList<1024, 129>> | null | undefined,
    Pinned<BSSStringList<1024, 129>> | null
  >
> = pinned(
  new LazyLock<
    Pinned<BSSStringList<1024, 129>> | null,
    Pinned<BSSStringList<1024, 129>> | null | undefined,
    Pinned<BSSStringList<1024, 129>> | null
  >(undefined, bssStringListInit),
);

class Alias implements Value {
  constructor(
    readonly path: Bytes,
    readonly tag: Tag,
    readonly nodeBuiltin: boolean,
  ) {}
}

function hardcodedModuleGet(name: Bytes, target: Target, opts: boolean): Alias | null {
  "use inline";
  const a = ResolveBuiltinsHardcodedModuleAlias.get(name, target, opts);
  return a !== null ? new Alias(a.path, a.tag, a.nodeBuiltin) : null;
}

/**
 * Intern a byte buffer into the process-lifetime `relative_paths_list`
 * `BSSStringList` singleton.
 *
 * PORTING.md §Forbidden bans `Vec.leak`/`Box.leak` for
 * fabricating `&'static [u8]`; route through the `relative_paths_list`
 * interner instead so the bytes are owned by a true process-lifetime
 * singleton (the `OnceLock`-style exception PORTING.md carves out).
 */
export function dupe(src: Bytes): Bytes {
  "use inline";
  return bssStringListPtrAppend<1024, 129, Bytes>(RELATIVE_PATHS_LIST.deref_3(), src, u8sCopyInto);
}
