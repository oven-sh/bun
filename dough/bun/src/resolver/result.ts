"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { letters } from "dough";
import { type Data, RANGE_NONE, rangeData } from "../ast/index.ts";
import { SideEffects } from "../ast/loader.ts";
import { Result as BunAllocResult } from "../bun-alloc/index.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { FD_INVALID, type Fd } from "../bun-core/util.ts";
import { ModuleType } from "../options-types/bundle-enums.ts";
import { Pragma } from "../options-types/jsx.ts";
import { Path } from "../paths/index.ts";
import type { BackRef } from "../ptr/index.ts";
import type { DirInfo } from "./dir-info.ts";
import type { ResolverErrorError } from "./error.ts";
import type { ESModule, PackageJSON } from "./package-json.ts";
import type { Resolver } from "./resolver.ts";

export type ResultFlags = u8;

export class PathPair implements Value {
  constructor(
    readonly primary: Inline<Pinned<Path>>,
    public secondary: Pinned<Path> | null,
  ) {}

  moved(): PathPair {
    return new PathPair(this.primary.copy(), this.secondary === null ? null : pinned(this.secondary.copy()));
  }

  become(this: Pinned<PathPair>, other: PathPair): void {
    this.primary.become(other.primary);
    this.secondary = other.secondary === null ? null : pinned(other.secondary.copy());
  }

  static default(): PathPair {
    return new PathPair(Path.empty(), null);
  }
}

export function internalBitFlagsDefault(): u8 {
  return 0;
}

export class Result implements Value {
  constructor(
    readonly pathPair: Inline<Pinned<PathPair>>,
    readonly jsx: Inline<Pinned<Pragma>>,
    public packageJson: Pinned<PackageJSON> | null,
    public primarySideEffectsData: SideEffects,
    public moduleType: ModuleType,
    public dirnameFd: Fd,
    public fileFd: Fd,
    /**
     * Pack boolean flags to reduce padding overhead.
     * Previously 6 separate bool fields caused ~42+ bytes of padding waste.
     */
    public flags: ResultFlags,
  ) {}

  moved(): Result {
    return new Result(
      this.pathPair.moved(),
      this.jsx.moved(),
      this.packageJson,
      this.primarySideEffectsData,
      this.moduleType,
      this.dirnameFd,
      this.fileFd,
      this.flags,
    );
  }

  become(this: Pinned<Result>, other: Result): void {
    this.pathPair.become(other.pathPair);
    this.jsx.become(other.jsx);
    this.packageJson = other.packageJson;
    this.primarySideEffectsData = other.primarySideEffectsData;
    this.moduleType = other.moduleType;
    this.dirnameFd = other.dirnameFd;
    this.fileFd = other.fileFd;
    this.flags = other.flags;
  }

  static default(): Result {
    "use inline";
    return new Result(
      PathPair.default(),
      /* jsx */ Pragma.default().moved(),
      /* packageJson */ null,
      SideEffects.HasSideEffects,
      ModuleType.Unknown,
      /* dirnameFd */ FD_INVALID,
      /* fileFd */ FD_INVALID,
      internalBitFlagsDefault(),
    );
  }

  path(this: Pinned<Result>): Pinned<Path> | null {
    "use inline";
    if (!this.pathPair.primary.isDisabled) return this.pathPair.primary;
    const second = this.pathPair.secondary;
    if (second !== null) {
      if (!second.isDisabled) return second;
    }
    return null;
  }

  pathConst(this: Pinned<Result>): Pinned<Path> | null {
    "use inline";
    if (!this.pathPair.primary.isDisabled) return this.pathPair.primary;
    const second = this.pathPair.secondary;
    if (second !== null) {
      if (!second.isDisabled) return second;
    }
    return null;
  }
}

export const enum ExternalKind {
  NotExternal,
  External,
  /** External, and the import specifier should be rewritten to the resolved path. */
  ExternalRewritePath,
}

export function resultFlagsIsExternal(self: ResultFlags): boolean {
  return (self & RESULT_FLAGS_IS_EXTERNAL) !== 0;
}

export function resultFlagsExternalKind(self: ResultFlags): ExternalKind {
  "use inline";
  if ((self & RESULT_FLAGS_IS_EXTERNAL) !== RESULT_FLAGS_IS_EXTERNAL) return ExternalKind.NotExternal;
  if ((self & RESULT_FLAGS_REWRITE_IMPORT_PATH) === RESULT_FLAGS_REWRITE_IMPORT_PATH) return ExternalKind.ExternalRewritePath;
  return ExternalKind.External;
}

export function resultFlagsSetExternalKind(self: ResultFlags, kind: ExternalKind): ResultFlags {
  "use inline";
  if (kind !== ExternalKind.NotExternal) self |= RESULT_FLAGS_IS_EXTERNAL;
  else self &= ~RESULT_FLAGS_IS_EXTERNAL & 255;
  if (kind === ExternalKind.ExternalRewritePath) self |= RESULT_FLAGS_REWRITE_IMPORT_PATH;
  else self &= ~RESULT_FLAGS_REWRITE_IMPORT_PATH & 255;
  return self;
}

export function resultFlagsIsStandaloneModule(self: ResultFlags): boolean {
  return (self & RESULT_FLAGS_IS_STANDALONE_MODULE) !== 0;
}

export function resultFlagsIsFromNodeModules(self: ResultFlags): boolean {
  return (self & RESULT_FLAGS_IS_FROM_NODE_MODULES) !== 0;
}

export function resultFlagsSetIsFromNodeModules(self: ResultFlags, v: boolean): ResultFlags {
  "use inline";
  if (v) self |= RESULT_FLAGS_IS_FROM_NODE_MODULES;
  else self &= ~RESULT_FLAGS_IS_FROM_NODE_MODULES & 255;
  return self;
}

export function resultFlagsEmitDecoratorMetadata(self: ResultFlags): boolean {
  return (self & RESULT_FLAGS_EMIT_DECORATOR_METADATA) !== 0;
}

export function resultFlagsSetEmitDecoratorMetadata(self: ResultFlags, v: boolean): ResultFlags {
  "use inline";
  if (v) self |= RESULT_FLAGS_EMIT_DECORATOR_METADATA;
  else self &= ~RESULT_FLAGS_EMIT_DECORATOR_METADATA & 255;
  return self;
}

export function resultFlagsExperimentalDecorators(self: ResultFlags): boolean {
  return (self & RESULT_FLAGS_EXPERIMENTAL_DECORATORS) !== 0;
}

export function resultFlagsSetExperimentalDecorators(self: ResultFlags, v: boolean): ResultFlags {
  "use inline";
  if (v) self |= RESULT_FLAGS_EXPERIMENTAL_DECORATORS;
  else self &= ~RESULT_FLAGS_EXPERIMENTAL_DECORATORS & 255;
  return self;
}

/** Effective `useDefineForClassFields`; `false` only when tsconfig set it to `false`. */
export function resultFlagsUseDefineForClassFields(self: ResultFlags): boolean {
  return (self & RESULT_FLAGS_SET_SEMANTICS_FOR_CLASS_FIELDS) !== RESULT_FLAGS_SET_SEMANTICS_FOR_CLASS_FIELDS;
}

export function resultFlagsSetUseDefineForClassFields(self: ResultFlags, v: boolean): ResultFlags {
  "use inline";
  if (!v) self |= RESULT_FLAGS_SET_SEMANTICS_FOR_CLASS_FIELDS;
  else self &= ~RESULT_FLAGS_SET_SEMANTICS_FOR_CLASS_FIELDS & 255;
  return self;
}

export const enum ResultUnionKind {
  Success,
  Failure,
  NotFound,
}
export type ResultUnion =
  | { readonly kind: ResultUnionKind.Success; readonly value: Pinned<Result> }
  | { readonly kind: ResultUnionKind.Failure; readonly value: ResolverErrorError }
  | { readonly kind: ResultUnionKind.NotFound };

export class DirEntryResolveQueueItem implements Value {
  constructor(
    public result: BunAllocResult,
    /** A slice of the threadlocal `dirInfoUncachedPath` buffer, so not `'static`. */
    public unsafePath: Bytes,
    /** Empty, or a `DirEntry.dir` from the dirname store. */
    public safePath: Bytes,
    public fd: Fd,
  ) {}

  clone(this: Pinned<DirEntryResolveQueueItem>): DirEntryResolveQueueItem {
    return new DirEntryResolveQueueItem(
      new BunAllocResult(this.result.hash, this.result.index, this.result.status),
      this.unsafePath,
      this.safePath,
      this.fd,
    );
  }
}

export class DebugLogs implements Value {
  constructor(
    readonly what: Inline<Pinned<Buf>>,
    readonly indent: Inline<Pinned<MutableString>>,
    readonly notes: Inline<Pinned<Vec<Data>>>,
  ) {}

  static init(): DebugLogs {
    "use inline";
    const mutable = MutableString.init(0);
    return new DebugLogs(new Buf(), mutable.moved(), new Vec<Data>());
  }

  increaseIndent(this: Pinned<DebugLogs>): void {
    "use cold";
    this.indent.append(letters(" "));
  }

  decreaseIndent(this: Pinned<DebugLogs>): void {
    "use cold";
    const newLen = this.indent.list.length - 1;
    this.indent.list.truncate(newLen);
  }

  addNote(this: Pinned<DebugLogs>, text: Pinned<Buf>): void {
    "use cold";
    const len = this.indent.len();
    let finalText: Pinned<Buf>;
    if (len > 0) {
      const text2 = pinned(new Buf(text.length + len));
      text2.add(this.indent.list.bytes());
      text2.add(text.bytes());
      // d.notes.allocator.free(_text) — drop(text) is implicit
      finalText = text2;
    } else {
      finalText = text;
    }
    this.notes.push(rangeData(null, RANGE_NONE, finalText));
  }

  addNoteFmt(this: Pinned<DebugLogs>, args: string): void {
    "use cold";
    const buf = pinned(new Buf());
    buf.addText(args);
    this.addNote(buf);
  }
}

export const enum FlushMode {
  Fail,
  Success,
}

/** `&mut T`, whose debug logs are indented until this drops. */
export class IndentedESModule implements Value {
  constructor(public value: Pinned<ESModule>) {}

  static new(target: Pinned<ESModule>): IndentedESModule {
    "use inline";
    const debug = target.hasDebugLogsDebugLogs();
    if (debug !== null) debug.increaseIndent();
    return new IndentedESModule(target);
  }

  drop(this: Pinned<IndentedESModule>): void {
    "use inline";
    const debug = this.value.hasDebugLogsDebugLogs();
    if (debug !== null) debug.decreaseIndent();
  }

  [Symbol.dispose](this: Pinned<IndentedESModule>): void {
    "use inline";
    this.drop();
  }
}

/** `&mut T`, whose debug logs are indented until this drops. */
export class IndentedResolver implements Value {
  unused: u8 = 0;

  constructor(readonly value: Resolver) {}

  static new(target: Resolver): IndentedResolver {
    "use inline";
    const debug = target.hasDebugLogsDebugLogs();
    if (debug !== null) debug.increaseIndent();
    return new IndentedResolver(target);
  }

  drop(this: Pinned<IndentedResolver>): void {
    "use inline";
    const debug = this.value.hasDebugLogsDebugLogs();
    if (debug !== null) debug.decreaseIndent();
  }

  [Symbol.dispose](this: Pinned<IndentedResolver>): void {
    "use inline";
    this.drop();
  }
}

export class MatchResult implements Value {
  constructor(
    readonly pathPair: Inline<Pinned<PathPair>>,
    public dirnameFd: Fd,
    public fileFd: Fd,
    public isNodeModule: boolean,
    public packageJson: Pinned<PackageJSON> | null,
    public dirInfo: BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null,
    public moduleType: ModuleType,
    public isExternal: boolean,
  ) {}

  become(this: Pinned<MatchResult>, other: MatchResult): void {
    this.pathPair.become(other.pathPair);
    this.dirnameFd = other.dirnameFd;
    this.fileFd = other.fileFd;
    this.isNodeModule = other.isNodeModule;
    this.packageJson = other.packageJson;
    this.dirInfo = other.dirInfo;
    this.moduleType = other.moduleType;
    this.isExternal = other.isExternal;
  }

  static default(): MatchResult {
    "use inline";
    return new MatchResult(
      PathPair.default(),
      /* dirnameFd */ FD_INVALID,
      /* fileFd */ FD_INVALID,
      /* isNodeModule */ false,
      /* packageJson */ null,
      /* dirInfo */ null,
      ModuleType.Unknown,
      /* isExternal */ false,
    );
  }
}

/**
 * Discriminant-only return for the resolver call chain. The `MatchResult`
 * payload (~300 bytes) is written through an `out: &mut MatchResult` parameter
 * instead of being moved by value through every nested level. **`out` is only
 * valid to read when the returned status is `Success`**; on `NotFound` /
 * `Failure` it may hold partially-written state from an earlier
 * attempt and must be ignored.
 */
export const enum MatchStatusKind {
  NotFound,
  Success,
  Failure,
}
export type MatchStatus =
  | { readonly kind: MatchStatusKind.NotFound }
  | { readonly kind: MatchStatusKind.Success }
  | { readonly kind: MatchStatusKind.Failure; readonly value: ResolverErrorError };

export function matchStatusIsSuccess(self: MatchStatus): boolean {
  "use inline";
  if (self.kind === MatchStatusKind.Success) return true;
  return false;
}

export class LoadResult implements Value {
  constructor(
    /**
     * Interned in `DirnameStore`/`FilenameStore` (process-lifetime singletons),
     * so the `'static` borrow is genuine.
     */
    readonly path: Bytes,
    readonly dirnameFd: Fd,
    readonly fileFd: Fd,
  ) {}
}

const RESULT_FLAGS_EMIT_DECORATOR_METADATA: ResultFlags = 1 << 5;
const RESULT_FLAGS_EXPERIMENTAL_DECORATORS: ResultFlags = 1 << 6;
export const RESULT_FLAGS_IS_EXTERNAL: ResultFlags = 1 << 0;
const RESULT_FLAGS_IS_FROM_NODE_MODULES: ResultFlags = 1 << 3;
export const RESULT_FLAGS_IS_STANDALONE_MODULE: ResultFlags = 1 << 2;
const RESULT_FLAGS_REWRITE_IMPORT_PATH: ResultFlags = 1 << 1;

/** tsconfig `"useDefineForClassFields": false` was set explicitly. */
const RESULT_FLAGS_SET_SEMANTICS_FOR_CLASS_FIELDS: ResultFlags = 1 << 7;
