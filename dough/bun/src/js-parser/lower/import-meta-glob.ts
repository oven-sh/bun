"use on demand";
import { Buf, concat, orderOfBytes, stripPrefix, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isAsciiAlphanumeric, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, orNull, orderOf, unfailing, unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { boxed } from "../../../rust/pointers.ts";
import { unlessPutOff } from "../../../rust/threads.ts";
import { Vec, pinned, roomy, sortPart, vecOf } from "../../../rust/vec.ts";
import { ch, int, letters, rawEquals } from "dough";
import { ExistsAtType, GlobWalker, ThrownSysErrorError, existsAtType } from "../../ahead.ts";
import { Identifier as AstBIdentifier } from "../../ast/b.ts";
import { Binding } from "../../ast/binding.ts";
import {
  Arrow,
  Call,
  CallKind,
  CallUnwrap,
  Dot,
  type EArray,
  type ENumber,
  EObject,
  EString,
  type Identifier as AstEIdentifier,
  type Import as AstEImport,
  ImportMeta,
  New,
  type Unary,
  identifierInit,
  newImportIdentifier,
  newNumber,
} from "../../ast/e.ts";
import {
  type Data,
  DataKind as AstExprDataKind,
  EXPR_EMPTY,
  Expr,
  dataTagName,
  identifierIntoDataStore,
  importIdentifierIntoDataStore,
  numberIntoDataStore,
} from "../../ast/expr.ts";
import { FoldStringAdditionKind, foldStringAddition } from "../../ast/fold-string-addition.ts";
import { Arg, FnBody, NamespaceAlias, Property, PropertyKind } from "../../ast/g.ts";
import { FLAGS_IS_UNUSED } from "../../ast/import-record.ts";
import {
  type AstRef,
  ImportKind,
  LOC_EMPTY,
  type Loc,
  type Log,
  PROPERTY_NONE,
  REF_NONE,
  type Source,
  refInnerIndex,
} from "../../ast/index.ts";
import { T } from "../../ast/lexer-tables.ts";
import { Loader } from "../../ast/loader.ts";
import { ClauseItem, LocRef, storeRefAsPtr, storeStrEq_267 } from "../../ast/nodes.ts";
import { Code } from "../../ast/op.ts";
import { Import as AstSImport, Return, SExpr, Throw } from "../../ast/s.ts";
import { DataKind as AstStmtDataKind, Stmt } from "../../ast/stmt.ts";
import { type AstSymbol, Kind } from "../../ast/symbol.ts";
import { MetadataKind } from "../../ast/ts.ts";
import { astAllocVec, astBox_NamespaceAlias } from "../../bun-alloc/index.ts";
import { ArenaString } from "../../bun-alloc/mimalloc-arena.ts";
import { ThrownErrorError, errorName } from "../../bun-core/error.ts";
import { fmtIdentifier, hex2Upper } from "../../bun-core/fmt.ts";
import { handleOom2 } from "../../bun-core/global.ts";
import {
  contains,
  containsChar,
  indexOfCharUsize,
  isNonEmptyField,
  isValidUtf8,
  split,
  splitOnceChar,
  trimLeadingChar,
} from "../../bun-core/string/immutable.ts";
import { fdCwd } from "../../bun-core/util.ts";
import { vecAppend, vecAppend2, vecInitOne, vecInitOne2, vecSlice } from "../../collections/vec-ext.ts";
import { autoHashContextCtxEql_AstRef } from "../../collections/zig-hash-map.ts";
import { dropGlobWalkerSyscallAccessorFalse } from "../../common/members.ts";
import { ThrownNameTooLong, ThrownString } from "../../common/records.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import type { SyscallAccessor, WorkItem } from "../../glob/glob-walker.ts";
import { detectGlobSyntax, walkBunGlob } from "../../glob/index.ts";
import { classEnd, match } from "../../glob/matcher.ts";
import { ThrownJsParserErrorError } from "../error.ts";
import { findSymbol } from "../index.ts";
import {
  type ImportRecordList,
  addImportRecord,
  declareTempVar,
  importRecordListItemsMut,
  moduleScopeMut,
  newExpr,
  newSymbol,
  noteTrackedNamespaceUse,
  pLog,
  pS,
  recordUsage,
  tempVarName,
  transposeImport,
} from "../p.ts";
import type { P } from "../parse/index.ts";
import { TransposeState } from "../parser.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { allocSliceCopy, allocSliceCopy2, allocSliceFillIter2 } from "../../model/alloc/mimalloc-arena.ts";
import { LocalKey } from "../../model/std/thread/local.ts";
import { FileSystem, NODE_MODULES_NEEDLE, PathName, dirname, isAbsolute, isSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { fromPortable, toPortable } from "../../paths/portable.ts";
import type { Dir } from "../../sys/dir.ts";

const IMPORT_META_GLOB: Bytes = letters('"import.meta.glob" is expanded at transpile time, so call it directly and pass literals');

const THE_IMPORT_META: Bytes = letters(
  'The "import.meta.glob" option "eager" needs import statements, so it can\'t be used in a CommonJS module',
);

const LEFT_AS_WRITTEN_AT_FIRST: boolean = false;

let LEFT_AS_WRITTEN_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;

function LEFT_AS_WRITTEN(): Pinned<LocalKey<boolean>> {
  return (LEFT_AS_WRITTEN_HERE ??= pinned(new LocalKey<boolean>(LEFT_AS_WRITTEN_AT_FIRST)));
}

const RECORDED_AT_FIRST: Pinned<Vec<Pinned<ExpandedImportMetaGlob>>> | null = null;

let RECORDED_HERE: PerThread<Pinned<LocalKey<Pinned<Vec<Pinned<ExpandedImportMetaGlob>>> | null>> | null> = null;

function RECORDED(): Pinned<LocalKey<Pinned<Vec<Pinned<ExpandedImportMetaGlob>>> | null>> {
  return (RECORDED_HERE ??= pinned(new LocalKey<Pinned<Vec<Pinned<ExpandedImportMetaGlob>>> | null>(RECORDED_AT_FIRST)));
}

/** Not a `link_interface!`: some test binaries link the parser without the resolver. */
export class ImportMetaGlobHost implements Value {
  constructor(
    readonly resolver: unknown,
    readonly resolveAlias: (a: unknown, b: Bytes, c: Bytes) => [Pinned<Buf>, Pinned<Buf>] | null,
  ) {}

  static new(resolver: unknown, resolveAlias: (a: unknown, b: Bytes, c: Bytes) => [Pinned<Buf>, Pinned<Buf>] | null): ImportMetaGlobHost {
    return new ImportMetaGlobHost(resolver, resolveAlias);
  }

  withResolveAlias(importerDir: Bytes, glob: Bytes): [Pinned<Buf>, Pinned<Buf>] | null {
    return this.resolveAlias(this.resolver, importerDir, glob);
  }
}

/** A call as the parser has expanded it. `bun build --compile --aot` reads the file into a tree of its own and writes the same object there. */
export class ExpandedImportMetaGlob implements Value {
  constructor(
    /** Where the call starts in the source. */
    public start: i32,
    readonly result: ImportMetaGlobFiles | ThrownInvalidImportMetaGlob,
  ) {}
}

export class ImportMetaGlobFiles implements Value {
  constructor(
    /** The argument of `Object.keys()`, which needs no values. */
    readonly onlyKeys: boolean,
    readonly eager: boolean,
    /** Empty means the whole namespace. */
    readonly import_: Pinned<Buf>,
    /** The `type` import attribute. */
    readonly importType: Bytes | null,
    /** (key, import path) */
    readonly entries: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>,
  ) {}
}

export class InvalidImportMetaGlob implements Value {
  constructor(
    readonly start: i32,
    readonly message: Pinned<Buf>,
  ) {}
}

/** No parser on this thread expands a call until `parse` returns. */
export function leaveImportMetaGlobsAsWritten(parse: () => boolean): boolean {
  "use inline";
  const localkey = LEFT_AS_WRITTEN();
  const old = localkey.value;
  localkey.value = true;
  using restore = pinned(new LeaveImportMetaGlobsAsWrittenRestore(old));
  return parse();
}

class LeaveImportMetaGlobsAsWrittenRestore implements Value {
  constructor(public value: boolean) {}

  drop(this: Pinned<LeaveImportMetaGlobsAsWrittenRestore>): void {
    "use inline";
    const localkey = LEFT_AS_WRITTEN();
    localkey.value = this.value;
  }

  [Symbol.dispose](this: Pinned<LeaveImportMetaGlobsAsWrittenRestore>): void {
    "use inline";
    this.drop();
  }
}

/** Appends every call that a parser on this thread expands to `expanded` until `parse` returns. */
export function recordImportMetaGlobs(expanded: Pinned<Vec<Pinned<ExpandedImportMetaGlob>>>, parse: () => boolean): boolean {
  "use inline";
  const localkey = RECORDED();
  const old = localkey.value;
  localkey.value = expanded;
  using restore = pinned(new RecordImportMetaGlobsRestore(old));
  return parse();
}

class RecordImportMetaGlobsRestore implements Value {
  constructor(public value: Pinned<Vec<Pinned<ExpandedImportMetaGlob>>> | null) {}

  drop(this: Pinned<RecordImportMetaGlobsRestore>): void {
    "use inline";
    const localkey = RECORDED();
    localkey.value = this.value;
  }

  [Symbol.dispose](this: Pinned<RecordImportMetaGlobsRestore>): void {
    "use inline";
    this.drop();
  }
}

function record(loc: Loc, onlyKeys: boolean, expansion: Pinned<Expansion> | ThrownInvalid): void {
  "use cold";
  const localkey = RECORDED();
  const recorded = localkey.value;
  if (recorded === null) return;
  let result: ImportMetaGlobFiles | ThrownInvalidImportMetaGlob;
  if (!(expansion instanceof ThrownInvalid)) {
    const eager = expansion.eager;
    const import_ = pinned(Buf.of(expansion.import_));
    const loader = expansion.loader;
    const importType = loader !== null ? loader[1] : null;
    const all = expansion.entries.all();
    const entries = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
    entries.reserve(all.length);
    for (const item of all) entries.push([Buf.of(item[0]), Buf.of(item[1])]);
    result = new ImportMetaGlobFiles(onlyKeys, eager, import_, importType, entries);
  } else {
    const invalid = expansion.error;
    result = new ThrownInvalidImportMetaGlob(new InvalidImportMetaGlob(invalid.loc, Buf.of(invalid.message)));
  }
  recorded.push(new ExpandedImportMetaGlob(loc, result));
}

function importMetaGlobUseCmp(self: ImportMetaGlobUse, other: ImportMetaGlobUse): int {
  return orderOf(self, other);
}

/** Variant order matters, because the parser keeps the `max` over every use in the file. */
export const enum ImportMetaGlobUse {
  None,
  /** Has calls, but none could be expanded, which can depend on more than the source (tsconfig, the file system). */
  Called,
  /** Every expanded call needs import statements, so a CommonJS module falls back to `Called`. */
  ImportedEagerly,
  Expanded,
  Assigned,
}

class Options implements Value {
  constructor(
    readonly eager: boolean,
    readonly exhaustive: boolean,
    /** Empty means the whole namespace. */
    readonly import_: Bytes,
    /** Empty, or starts with `?`. */
    readonly query: Bytes,
    readonly base: Bytes,
  ) {}

  withEager(value: boolean): Options {
    "use inline";
    return new Options(/* eager */ value, this.exhaustive, this.import_, this.query, this.base);
  }

  withExhaustive(value: boolean): Options {
    "use inline";
    return new Options(this.eager, /* exhaustive */ value, this.import_, this.query, this.base);
  }

  withImport(value: Bytes): Options {
    "use inline";
    return new Options(this.eager, this.exhaustive, /* import_ */ value, this.query, this.base);
  }

  withBase(value: Bytes): Options {
    "use inline";
    return new Options(this.eager, this.exhaustive, this.import_, this.query, /* base */ value);
  }

  withQuery(value: Bytes): Options {
    "use inline";
    return new Options(this.eager, this.exhaustive, this.import_, /* query */ value, this.base);
  }

  static default(): Options {
    return new Options(/* eager */ false, /* exhaustive */ false, /* import_ */ NOTHING, /* query */ NOTHING, /* base */ NOTHING);
  }
}

/** A pattern split at its first segment that has glob syntax. */
class Pattern implements Value {
  constructor(
    readonly negated: boolean,
    /** Absolute. Empty when `glob` matches against the whole path. */
    readonly dir: Pinned<Buf>,
    readonly glob: Pinned<Buf>,
    /** No segment has glob syntax, and `glob` is the file name. */
    readonly isName: boolean,
  ) {}

  static new(negated: boolean, dir: Bytes, text: Bytes): Pattern | null {
    const text2 = cowDeref_U8s(withoutExtglobs(text));
    const segments = pinned(new Vec<Bytes>());
    const iterator = split(text2, letters("/"));
    for (let segment = iterator.iteratorNext(); segment !== null; segment = iterator.iteratorNext()) {
      if (!isNonEmptyField(segment)) continue;
      if (!(segment.length === 1 && segment[0] === ch("."))) {
        if (isText(segment, "..") && segments.length > 0 && !isText(segments.room[segments.length - 1], "..")) {
          if (segments.length > 0) segments.pop();
        } else {
          segments.push(segment);
        }
      }
    }
    const all = pinned(new Buf());
    let isFirst = true;
    for (const segment of segments.all()) {
      if (!isFirst) all.push(ch("/"));
      isFirst = false;
      all.add(segment);
    }
    const normalized = all.bytes();
    // Unescape plain names here, because on Windows the walker treats `\` as a separator.
    const names = pinned(new Buf(normalized.length));
    let rest = normalized;
    for (;;) {
      const parts = splitOnceChar(rest, ch("/"));
      let segment: Bytes;
      let after: Bytes | null;
      if (parts !== null) {
        const [partsSegment, partsAfter] = parts;
        segment = partsSegment;
        after = partsAfter;
      } else {
        segment = rest;
        after = null;
      }
      if (detectGlobSyntax(segment)) {
        const absolute = absoluteFrom(dir, names.bytes());
        if (absolute === null) return null;
        return new Pattern(negated, /* dir */ absolute, /* glob */ Buf.of(rest), /* isName */ false);
      }
      const nameStart = names.length;
      let bytes = segment;
      for (;;) {
        const left = bytes;
        if (left.length > 0) bytes = left.subarray(1);
        if (left.length === 0) break;
        const byte = left[0];
        let x: u8;
        if (byte === ch("\\")) {
          const left = bytes;
          if (left.length > 0) bytes = left.subarray(1);
          x = left.length > 0 ? left[0] : byte;
        } else {
          x = byte;
        }
        names.push(x);
      }
      if (after === null) {
        const absolute = absoluteFrom(dir, names.room.subarray(0, nameStart));
        if (absolute === null) return null;
        return new Pattern(negated, /* dir */ absolute, /* glob */ Buf.of(names.room.subarray(nameStart, names.length)), /* isName */ true);
      }
      names.push(ch("/"));
      rest = after;
    }
  }

  matches(file: Bytes): boolean {
    const path = pathBelow(this.dir.bytes(), file);
    if (path === null) return false;
    if (this.isName) return isSame(path, this.glob.bytes());
    const path2 = pinned(withPosixSeparators(path));
    return match(this.glob.bytes(), trimLeadingChar(path2.bytes(), ch("/"))).matches;
  }
}

class Expansion implements Value {
  constructor(
    readonly eager: boolean,
    readonly import_: Bytes,
    readonly loader: [Loader, Bytes] | null,
    /** The first pattern's location, where a failed import is reported. */
    public pathLoc: Loc,
    /** (key, import path) */
    readonly entries: Inline<Pinned<Vec<[Bytes, Bytes]>>>,
  ) {}

  moved(): Expansion {
    return new Expansion(this.eager, this.import_, this.loader, this.pathLoc, this.entries.moved());
  }

  importCall(this: Pinned<Expansion>, path: Bytes, loc: Loc): [Expr, Pinned<TransposeState>] {
    const state = pinned(
      new TransposeState(
        /* isAwaitTarget */ false,
        /* isThenCatchTarget */ false,
        /* isRequireImmediatelyAssignedToDecl */ false,
        loc,
        /* importLoader */ null,
        /* importOptions */ EXPR_EMPTY,
      ),
    );
    const loader = this.loader;
    if (loader !== null) {
      const [loader2, type] = loader;
      state.importLoader = loader2;
      state.importOptions = objectOf(
        letters("with"),
        objectOf(letters("type"), Expr.init(pinned(EString.init(type)), loc, ownIntoDataStore)),
      );
    }
    return [Expr.init(pinned(EString.init(path)), this.pathLoc, ownIntoDataStore), state.copy()];
  }
}

function isNodeModules(name: Bytes): boolean {
  return isText(name, "node_modules");
}

function pathBelow(ancestor: Bytes, path: Bytes): Bytes | null {
  const below2 = stripPrefixBytes(path, ancestor);
  if (below2 === null) return null;
  if (below2.length === 0 || ancestor.length === 0 || isSep(ancestor[ancestor.length - 1])) return below2;
  if (below2.length === 0) return null;
  const below = below2.subarray(1);
  const separator = below2[0];
  return isSep(separator) ? below : null;
}

/** Vite leaves these unescaped in `query` keys and values, plus `=` in values. */
const QUERY_PUNCTUATION: Bytes = bytesOf(";,?:@$-_.!~*'()|`^");

function appendQueryComponent(out: Pinned<Buf>, text: Bytes, isKey: boolean): void {
  for (const byte of text) {
    if (isAsciiAlphanumeric(byte) || containsChar(QUERY_PUNCTUATION, byte) || (byte === ch("=") && !isKey)) {
      out.push(byte);
    } else if (byte === ch(" ")) {
      out.push(ch("+"));
    } else {
      const hex = hex2Upper(byte);
      out.pushAll(ch("%"), hex[0], hex[1]);
    }
  }
}

function absoluteFrom(dir: Bytes, path: Bytes): Pinned<Buf> | null {
  let absolute: Pinned<GenericPath<Pinned<HeapBackend>>> | null;
  try {
    absolute = GenericPath.resolve([dir, path]).checkLen();
  } catch (e) {
    if (!(e instanceof ThrownNameTooLong)) throw e;
    absolute = null;
  }
  if (absolute === null) return null;
  return Buf.of(absolute.asSlice());
}

function withPosixSeparators(path: Bytes): Buf {
  const portable = toPortable(path);
  const buf: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
  return buf.moved();
}

function specifierFrom(from: Bytes, to: Bytes): Pinned<Buf> | null {
  const path = pinned(GenericPath.relative(from, to).intoPortable());
  if (!startsWithText(path.asSlice(), "../")) path.prepend(letters("./"));
  const result: Pinned<GenericPath<Pinned<HeapBackend>>> | null = orNull(() => path.checkLen(), ThrownNameTooLong);
  if (result === null) return null;
  return Buf.of(result.asSlice());
}

function isNotAnImportPath(path: Bytes, relative: Bytes, isBundling: boolean): boolean {
  // The runtime parses everything after `?` as a query.
  return !isValidUtf8(path) || containsChar(relative, ch("\\")) || (!isBundling && containsChar(path, ch("?")));
}

class Invalid implements Value {
  constructor(
    readonly loc: Loc,
    readonly message: Bytes,
  ) {}
}

export class Literals implements Value {
  constructor(
    public globs: Lasting<[Bytes, Loc][]>,
    readonly options: Options,
  ) {}
}

/** Folds `-1`, `+1` and `!0` (a minifier's `true`) into literals. */
function literal(expr: Expr): Expr {
  const operators = pinned(new Vec<Code>());
  let operand = expr;
  for (;;) {
    const data = operand.data;
    if (data.kind !== AstExprDataKind.EUnary) break;
    const unary = data.value;
    operators.push(storeRefAsPtr<Pinned<Unary>>(unary)!.op);
    operand = storeRefAsPtr<Pinned<Unary>>(unary)!.value;
  }
  let data = operand.data;
  const all = operators.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const operator = all[i];
    const data2 = data;
    let data3: Data;
    if (operator === Code.UnNeg && data2.kind === AstExprDataKind.ENumber) {
      const number = data2.value;
      data3 = { kind: AstExprDataKind.ENumber, value: newNumber(-number) };
    } else if (operator === Code.UnPos && data2.kind === AstExprDataKind.ENumber) {
      data3 = data;
    } else if (operator === Code.UnNot && data2.kind === AstExprDataKind.ENumber) {
      const number = data2.value;
      data3 = { kind: AstExprDataKind.EBoolean, value: number === 0 || !rawEquals(number, number) };
    } else if (operator === Code.UnNot && data2.kind === AstExprDataKind.EBoolean) {
      const boolean_ = data2.value;
      data3 = { kind: AstExprDataKind.EBoolean, value: !boolean_ };
    } else {
      return expr;
    }
    data = data3;
  }
  return new Expr(expr.loc, data);
}

/** Vite has no extglobs like `@(a|b)`. Escapes the `(` as `[(]`, since the walker treats `\` as a separator on Windows. */
function withoutExtglobs(pattern: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (!containsChar(pattern, ch("("))) {
    return { kind: CowKind.Borrowed, value: pattern };
  }
  const out = pinned(new Buf(pattern.length + 4));
  let at: usize = 0;
  for (;;) {
    if (at >= pattern.length) break;
    const byte = pattern[at];
    let len: usize;
    if (byte === ch("\\")) {
      len = 2;
    } else if (byte === ch("[")) {
      const end = classEnd(pattern, at);
      len = end !== null ? end - at : 1;
    } else {
      len = 1;
    }
    out.add(pattern.subarray(at, Math.min(at + len, pattern.length)));
    at += len;
    switch (byte) {
      case 64:
      case 43:
      case 63:
      case 42:
      case 33: {
        if (at < pattern.length && pattern[at] === ch("(")) {
          out.addShort(0x5d285bn, 3);
          at++;
        }
        break;
      }
    }
  }
  return { kind: CowKind.Owned, value: out };
}

function findFiles(patterns: Lasting<Pattern[]>, exhaustive: boolean, importer: Bytes): Vec<Pinned<Buf>> {
  const files = pinned(new Vec<Pinned<Buf>>());
  // Only skip "node_modules" below the directory all patterns share, which may itself be inside one.
  let sharedDir: Bytes | null = null;
  for (const pattern of patterns) {
    if (pattern.negated) continue;
    let shared: Bytes = sharedDir ?? pattern.dir.bytes();
    while (pathBelow(shared, pattern.dir.bytes()) === null) {
      shared = dirname(shared) ?? NOTHING;
    }
    sharedDir = shared;
    if (pattern.isName) {
      const file = pinned(GenericPath.resolve([pattern.dir.bytes(), pattern.glob.bytes()]));
      const result = caught(() => existsAtType(fdCwd(), file.asSlice()), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError) && result === ExistsAtType.File) files.push(Buf.of(file.asSlice()));
      continue;
    }
    let walked2:
      Pinned<GlobWalker<SyscallAccessor, Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>>> | ThrownSysErrorError | ThrownErrorError;
    try {
      const globWalkers = GlobWalker.initWithCwdSyscallAccessor(
        pattern.glob.bytes(),
        pattern.dir.bytes(),
        exhaustive,
        true,
        true,
        false,
        true,
        !exhaustive ? isNodeModules : null,
      );
      const f = (
        walker: Pinned<GlobWalker<SyscallAccessor, Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>>> | ThrownSysErrorError,
      ): Pinned<GlobWalker<SyscallAccessor, Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>>> | ThrownSysErrorError => {
        let walkerLives = true;
        try {
          if (!(walker instanceof ThrownSysErrorError)) {
            walkerLives = false;
            let walkerLives2 = true;
            try {
              try {
                const bunGlob = walkBunGlob(walker);
                if (bunGlob instanceof ThrownSysErrorError) throw bunGlob;
                walkerLives2 = false;
                return walker;
              } catch (e) {
                if (!(e instanceof ThrownSysErrorError)) throw e;
                return e;
              }
            } finally {
              if (walkerLives2) dropGlobWalkerSyscallAccessorFalse(walker);
            }
          }
          const err = walker.error;
          return new ThrownSysErrorError(err);
        } finally {
          if (walkerLives && !(walker instanceof ThrownSysErrorError)) dropGlobWalkerSyscallAccessorFalse(walker);
        }
      };
      walked2 = f(globWalkers);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      walked2 = e;
    }
    const walked:
      Pinned<GlobWalker<SyscallAccessor, Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>>> | ThrownSysErrorError | ThrownErrorError =
      walked2;
    let resultLives = true;
    try {
      if (!(walked2 instanceof ThrownErrorError) && !(walked2 instanceof ThrownSysErrorError)) {
        const walker = walked2;
        resultLives = false;
        try {
          for (const item of walker.matchedPaths.inner.getKeys()) {
            files.push(Buf.of(item));
          }
        } finally {
          dropGlobWalkerSyscallAccessorFalse(walker);
        }
      } else {
        done2: {
          if (!(walked2 instanceof ThrownErrorError) && walked2 instanceof ThrownSysErrorError) {
            const err = walked2.error;
            const errno = err.getErrno();
            if (errno === SystemErrno.ENOENT || errno === SystemErrno.ENOTDIR) break done2;
          }
          if (!(walked2 instanceof ThrownErrorError) && walked2 instanceof ThrownSysErrorError) {
            const err = walked2.error;
            throw new ThrownString(`"import.meta.glob" could not read a directory: ${displayed(err)}`);
          }
          if (!(walked2 instanceof ThrownErrorError)) unreachable();
          const err = walked2.error;
          throw new ThrownString(`"import.meta.glob" failed: ${errorName(err)}`);
        }
      }
    } finally {
      if (resultLives && !(walked instanceof ThrownErrorError) && !(walked instanceof ThrownSysErrorError))
        dropGlobWalkerSyscallAccessorFalse(walked);
    }
  }
  const belowSharedDir = Math.max((sharedDir ?? NOTHING).length - 1, 0);
  files.retain(
    file =>
      !isSame(file.bytes(), importer) &&
      (exhaustive || !contains(file.room.subarray(belowSharedDir, file.length), NODE_MODULES_NEEDLE)) &&
      !patterns.some(x => x.negated && x.matches(file.bytes())),
  );
  sortPart(files.room, 0, files.length, (x, y) => {
    const buffer = pinned(withPosixSeparators(x.bytes()));
    const buffer2 = pinned(withPosixSeparators(y.bytes()));
    return orderOfBytes(buffer.bytes(), buffer2.bytes());
  });
  files.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  return files.moved();
}

/** Kept out of `P` so this code isn't monomorphized for every parser configuration. */
class Arguments implements Value {
  constructor(
    readonly log: Log,
    public source: Pinned<Source>,
  ) {}

  warn(this: Pinned<Arguments>, loc: Loc, message: string): void {
    "use inline";
    if (!this.source.path.isNodeModule()) {
      this.log.addWarningFmt(this.source, loc, message);
    }
  }

  invalid<U>(this: Pinned<Arguments>, loc: Loc, message: string): U {
    const s = ArenaString.newIn();
    s.writeStr(`${message}`)!;
    throw new ThrownInvalid(new Invalid(loc, bytesNear(s.intoBumpStr())));
  }

  read(this: Pinned<Arguments>, call: Pinned<Call>, loc: Loc): Literals {
    const args = vecSlice<Vec<Expr>, Expr>(call.args);
    if (args.length === 0 || args.length > 2) {
      return this.invalid<Literals>(loc, `"import.meta.glob" expects 1 or 2 arguments, but got ${args.length}`);
    }
    const globs = pinned(new Vec<[Bytes, i32]>());
    const data = args[0].data;
    const items: Pinned<Vec<Expr>> =
      data.kind === AstExprDataKind.EArray
        ? vecOf(vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(data.value)!.items).slice())
        : vecOf<Expr>([args[0]]);
    for (const item of items.all()) {
      const data = item.data;
      if (data.kind !== AstExprDataKind.EMissing) {
        if (data.kind === AstExprDataKind.EString) {
          const glob = data.value;
          const glob2 = storeRefAsPtr<Pinned<EString>>(glob)!.slice();
          if (containsChar(glob2, 0)) return this.invalid<Literals>(item.loc, "Expected a glob pattern without a null byte");
          globs.push([glob2, item.loc]);
        } else {
          return this.invalid<Literals>(item.loc, `Expected a glob pattern to be a string literal, but got ${dataTagName(item.data)}`);
        }
      }
    }
    const sliceCopy = allocSliceCopy(globs.all());
    let options: Options;
    if (1 < args.length) {
      const argsOptions = args[1];
      options = this.options(argsOptions);
    } else {
      options = Options.default();
    }
    return new Literals(sliceCopy, options);
  }

  expand(this: Pinned<Arguments>, given: Pinned<Literals>, loc: Loc, host: ImportMetaGlobHost, isBundling: boolean): Expansion {
    const globs = given.globs;
    const options = given.options;
    // Vite's `?raw` and `?url` map to loaders, and the bundler can't resolve a path with a query.
    const optionsQuery = options.query;
    const loader: [Loader, Bytes] | null = isText(optionsQuery, "?raw")
      ? [Loader.Text, letters("text")]
      : isText(optionsQuery, "?url")
        ? [Loader.File, letters("file")]
        : null;
    const query = loader !== null && isBundling ? NOTHING : options.query;
    const expansion = pinned(new Expansion(options.eager, options.import_, loader, loc, /* entries */ new Vec<[Bytes, Bytes]>()));
    if (globs.length === 0) return expansion.moved();
    const firstGlob = globs[0][0];
    const pathLoc = globs[0][1];
    expansion.pathLoc = pathLoc;
    // `process.chdir()` on another thread overwrites this in place and NUL-terminates it.
    const root = pinned(Buf.of(FileSystem.instance().getTopLevelDir()));
    const root2 = root.room.subarray(0, indexOfCharUsize(root.bytes(), 0) ?? root.length);
    const source = this.source;
    const dirname2 = dirname(source.path.text);
    const importerDir: Bytes | null = dirname2 !== null && source.path.isFile() && isAbsolute(source.path.text) ? dirname2 : null;
    const isRelative = globs.every(([glob]) => {
      return glob.length > 0 && (glob[0] === 46 || glob[0] === 33);
    });
    if (importerDir === null && options.base.length === 0 && isRelative) {
      return this.invalid<Expansion>(
        pathLoc,
        `Expected a glob pattern in a module that is not a file to start with "/", but got "${asUtf8(firstGlob)}"`,
      );
    }
    const base = options.base;
    let baseDir: Pinned<Buf> | null;
    if (base.length === 0) {
      baseDir = Buf.of(importerDir ?? root2);
    } else if (base.length >= 1 && base[0] === ch("/")) {
      const base2 = base.subarray(1);
      baseDir = absoluteFrom(root2, cowDeref_U8s(fromPortable(base2)));
    } else {
      baseDir = absoluteFrom(importerDir ?? root2, cowDeref_U8s(fromPortable(base)));
    }
    if (baseDir === null) return this.invalid<Expansion>(loc, 'The "import.meta.glob" option "base" is too long');
    const patterns = pinned(roomy<Pattern>(globs.length));
    for (const [glob, globLoc] of globs) {
      let negated: boolean;
      let glob2: Bytes;
      if (glob.length >= 1 && glob[0] === ch("!")) {
        const glob3 = glob.subarray(1);
        negated = true;
        glob2 = glob3;
      } else {
        negated = false;
        glob2 = glob;
      }
      const fromRoot = stripPrefix(glob2, "/");
      let pattern: Pattern | null;
      if (fromRoot !== null) {
        pattern = Pattern.new(negated, root2, fromRoot);
      } else if (startsWithText(glob2, "./") || startsWithText(glob2, "../")) {
        pattern = Pattern.new(negated, baseDir.bytes(), glob2);
      } else if (startsWithText(glob2, "**")) {
        if (negated) {
          pattern = new Pattern(negated, /* dir */ new Buf(), Buf.of(glob2), /* isName */ false);
        } else {
          pattern = Pattern.new(negated, root2, glob2);
        }
      } else {
        const withResolveAlias = host.withResolveAlias(importerDir ?? root2, glob2);
        if (withResolveAlias !== null) {
          const [dir, aliased] = withResolveAlias;
          if (containsChar(dir.bytes(), 0) || containsChar(aliased.bytes(), 0)) {
            return this.invalid<Expansion>(globLoc, `Expected the path alias of "${asUtf8(glob2)}" without a null byte`);
          }
          pattern = Pattern.new(negated, dir.bytes(), aliased.bytes());
        } else {
          return this.invalid<Expansion>(
            globLoc,
            `Expected a glob pattern to start with "/", "./", "../", "**" or a path alias, but got "${asUtf8(glob2)}"`,
          );
        }
      }
      if (pattern === null) return this.invalid<Expansion>(globLoc, "The glob pattern is too long");
      const pattern2 = pattern;
      patterns.push(pattern2);
    }
    const files = caught((): Pinned<Vec<Pinned<Buf>>> => findFiles(patterns.all(), options.exhaustive, source.path.text), ThrownString);
    if (files instanceof ThrownString) {
      const message = files.error;
      return this.invalid<Expansion>(pathLoc, message);
    }
    expansion.entries.reserve(files.length);
    for (const file of files.all()) {
      const importPath: Pinned<Buf> | null =
        importerDir !== null ? specifierFrom(importerDir, file.bytes()) : withPosixSeparators(file.bytes());
      let key: Pinned<Buf> | null;
      if (options.base.length !== 0) {
        key = specifierFrom(baseDir.bytes(), file.bytes());
      } else if (isRelative) {
        key = importPath !== null ? importPath.clone() : null;
      } else {
        const fromRoot = specifierFrom(root2, file.bytes());
        if (fromRoot !== null) {
          const key2 = stripPrefix(fromRoot.bytes(), ".");
          key = key2 !== null && startsWithText(key2, "/") ? Buf.of(key2) : fromRoot;
        } else {
          key = null;
        }
      }
      if (!(importPath !== null && key !== null)) {
        return this.invalid<Expansion>(pathLoc, `The path to "${asUtf8(file.bytes())}" is too long`);
      }
      const relative = importerDir !== null ? importPath : key;
      if (isNotAnImportPath(importPath.bytes(), relative.bytes(), isBundling)) {
        this.warn(pathLoc, `"import.meta.glob" skipped "${asUtf8(importPath.bytes())}" because its name can't be used in an import`);
        continue;
      }
      expansion.entries.push([allocSliceCopy2(key.bytes()), allocSliceCopy2(concat(importPath.bytes(), query).bytes())]);
    }
    return expansion.moved();
  }

  option(this: Pinned<Arguments>, property: Pinned<Property>, objectLoc: Loc): [Bytes, Expr, Expr] {
    const { kind: x, key, value } = property;
    if (!(x === PropertyKind.Normal && key !== null && value !== null)) {
      const expr = property.key ?? property.value;
      return this.invalid<[Bytes, Expr, Expr]>(
        expr !== null ? expr.loc : objectLoc,
        'Expected the options of "import.meta.glob" to be plain properties',
      );
    }
    const data = key.data;
    if (data.kind !== AstExprDataKind.EString) {
      return this.invalid<[Bytes, Expr, Expr]>(
        key.loc,
        `Expected the name of an "import.meta.glob" option to be a literal, but got ${dataTagName(key.data)}`,
      );
    }
    const name = data.value;
    return [storeRefAsPtr<Pinned<EString>>(name)!.slice(), key, literal(value)];
  }

  options(this: Pinned<Arguments>, arg: Expr): Options {
    const data = arg.data;
    if (data.kind !== AstExprDataKind.EObject) {
      return this.invalid<Options>(
        arg.loc,
        `Expected the options of "import.meta.glob" to be an object literal, but got ${dataTagName(arg.data)}`,
      );
    }
    const object = data.value;
    let options = Options.default();
    let as = NOTHING;
    for (const property of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(object)!.properties)) {
      const option = this.option(property, arg.loc);
      const [name, key, value] = option;
      const data = value.data;
      if (isText(name, "eager") && data.kind === AstExprDataKind.EBoolean) {
        const eager = data.value;
        options = options.withEager(eager);
        continue;
      }
      if (isText(name, "exhaustive") && data.kind === AstExprDataKind.EBoolean) {
        const exhaustive = data.value;
        options = options.withExhaustive(exhaustive);
        continue;
      }
      if (isText(name, "caseSensitive") && data.kind === AstExprDataKind.EBoolean && data.value) continue;
      if (isText(name, "caseSensitive") && data.kind === AstExprDataKind.EBoolean)
        return this.invalid<Options>(value.loc, 'The "import.meta.glob" option "caseSensitive: false" is not supported');
      if (isText(name, "import") && data.kind === AstExprDataKind.EString) {
        const import_ = data.value;
        const next = storeRefAsPtr<Pinned<EString>>(import_)!.slice();
        options = options.withImport(next);
        continue;
      }
      if (isText(name, "base") && data.kind === AstExprDataKind.EString) {
        const base = data.value;
        const next = storeRefAsPtr<Pinned<EString>>(base)!.slice();
        options = options.withBase(next);
        if (
          options.base.length !== 0 &&
          !startsWithText(options.base, "/") &&
          !startsWithText(options.base, "./") &&
          !startsWithText(options.base, "../")
        ) {
          return this.invalid<Options>(
            value.loc,
            `Expected the "import.meta.glob" option "base" to start with "/", "./" or "../", but got "${asUtf8(options.base)}"`,
          );
        }
        if (containsChar(options.base, 0))
          return this.invalid<Options>(value.loc, 'Expected the "import.meta.glob" option "base" without a null byte');
        continue;
      }
      if (isText(name, "as") && data.kind === AstExprDataKind.EString) {
        const query = data.value;
        as = storeRefAsPtr<Pinned<EString>>(query)!.slice();
        continue;
      }
      if (isText(name, "query") && data.kind === AstExprDataKind.EString) {
        const query = data.value;
        const next = storeRefAsPtr<Pinned<EString>>(query)!.slice();
        options = options.withQuery(next);
        continue;
      }
      if (isText(name, "query") && data.kind === AstExprDataKind.EObject) {
        const query = data.value;
        const next = this.query(storeRefAsPtr<EObject>(query)!, value.loc);
        options = options.withQuery(next);
        continue;
      }
      let expected: string;
      if (isText(name, "eager") || isText(name, "exhaustive") || isText(name, "caseSensitive")) {
        expected = "a boolean";
      } else if (isText(name, "import") || isText(name, "base") || isText(name, "as")) {
        expected = "a string";
      } else if (isText(name, "query")) {
        expected = "a string or an object";
      } else {
        return this.invalid<Options>(key.loc, `Unknown "import.meta.glob" option "${asUtf8(name)}"`);
      }
      return this.invalid<Options>(
        value.loc,
        `Expected the "import.meta.glob" option "${asUtf8(name)}" to be ${expected} literal, but got ${dataTagName(value.data)}`,
      );
    }
    if (as.length !== 0) {
      if (options.query.length !== 0)
        return this.invalid<Options>(arg.loc, 'The "import.meta.glob" options "as" and "query" cannot be used together');
      if (isText(as, "raw") || isText(as, "url")) {
        const optionsImport = options.import_;
        if (!(
          optionsImport.length === 0 ||
          isText(optionsImport, "default") ||
          (optionsImport.length === 1 && optionsImport[0] === ch("*"))
        )) {
          return this.invalid<Options>(
            arg.loc,
            `Expected the "import.meta.glob" option "import" to be "default" or "*" when "as" is "${asUtf8(as)}", but got "${asUtf8(options.import_)}"`,
          );
        }
        if (options.import_.length === 0) options = options.withImport(letters("default"));
      }
      options = options.withQuery(as);
    }
    if (options.query.length !== 0 && !startsWithText(options.query, "?"))
      options = options.withQuery(allocSliceCopy2(concat(letters("?"), options.query).bytes()));
    if (isText(options.import_, "*")) options = options.withImport(NOTHING);
    return options;
  }

  query(this: Pinned<Arguments>, query: EObject, loc: Loc): Bytes {
    const out = pinned(new Buf());
    for (const property of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(query.properties)) {
      const option = this.option(property, loc);
      const [name, , value] = option;
      const data = value.data;
      let text: Expr;
      if (data.kind === AstExprDataKind.ENumber || data.kind === AstExprDataKind.EBoolean) {
        const empty = Expr.init(pinned(EString.init(NOTHING)), value.loc, ownIntoDataStore);
        text = foldStringAddition(value, empty, FoldStringAdditionKind.Normal) ?? value;
      } else {
        text = value;
      }
      const textData = text.data;
      if (textData.kind !== AstExprDataKind.EString) {
        return this.invalid<Bytes>(
          value.loc,
          `Expected a value of the "import.meta.glob" option "query" to be a string, number or boolean literal, but got ${dataTagName(value.data)}`,
        );
      }
      const textDataText = textData.value;
      if (out.length !== 0) out.push(ch("&"));
      appendQueryComponent(out, name, true);
      const text2 = storeRefAsPtr<Pinned<EString>>(textDataText)!.slice();
      if (text2.length !== 0) {
        out.push(ch("="));
        appendQueryComponent(out, text2, false);
      }
    }
    return allocSliceCopy2(out.bytes());
  }
}

function objectOf(key: Bytes, value: Expr): Expr {
  const key2 = Expr.init(pinned(EString.init(key)), value.loc, ownIntoDataStore);
  const properties = pinned(
    vecInitOne(
      pinned(
        new Property(
          /* initializer */ null,
          PropertyKind.Normal,
          /* flags */ PROPERTY_NONE,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          key2,
          value,
          { kind: MetadataKind.MNone },
        ),
      ),
    ),
  );
  return Expr.init(
    new EObject(
      properties.moved(),
      /* commaAfterSpread */ LOC_EMPTY,
      /* isSingleLine */ true,
      /* isParenthesized */ false,
      /* wasOriginallyMacro */ false,
      /* closeBraceLoc */ LOC_EMPTY,
    ),
    value.loc,
    ownIntoDataStore,
  );
}

function arrowOf(args: Lasting<AstRef[]>, body: Stmt): Expr {
  const loc = body.loc;
  const all = pinned(new Vec<Pinned<Arg>>());
  all.reserve(args.length);
  for (const arg of args) {
    const binding = Binding.alloc(pinned(new AstBIdentifier(arg)), loc);
    all.push(new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone }));
  }
  const allArgs = all.all();
  return Expr.init(
    pinned(
      new Arrow(
        allArgs,
        new FnBody(loc, allocSliceCopy([body])),
        /* isAsync */ false,
        /* hasRestArg */ false,
        /* preferExpr */ body.data.kind === AstStmtDataKind.SReturn,
        /* hasReactHooksSuppression */ false,
      ),
    ),
    loc,
    ownIntoDataStore,
  );
}

function arrow(args: Lasting<AstRef[]>, value: Expr): Expr {
  "use inline";
  return arrowOf(args, Stmt.alloc(pinned(new Return(value)), value.loc));
}

function throwingFunction(typeError: AstRef, message: Bytes, loc: Loc): Expr {
  const target = Expr.init<AstEIdentifier>(identifierInit(typeError), loc, identifierIntoDataStore);
  const args = pinned(vecInitOne2(Expr.init(pinned(EString.init(message)), loc, ownIntoDataStore)));
  const value = Expr.init(
    pinned(
      new New(
        target,
        args.moved(),
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* closeParensLoc */ LOC_EMPTY,
        /* isInTailPosition */ false,
      ),
    ),
    loc,
    ownIntoDataStore,
  );
  return arrowOf([], Stmt.alloc(pinned(new Throw(value)), loc));
}

function isImportMetaGlob(expr: Expr): boolean {
  const data = expr.data;
  if (data.kind === AstExprDataKind.EDot) {
    const dot = data.value;
    const holds =
      storeRefAsPtr<Pinned<Dot>>(dot)!.optionalChain === null &&
      storeStrEq_267(storeRefAsPtr<Pinned<Dot>>(dot)!.name, letters("glob")) &&
      storeRefAsPtr<Pinned<Dot>>(dot)!.target.data.kind === AstExprDataKind.EImportMeta;
    if (holds) return true;
  }
  return false;
}

/** Lets `Object.keys(import.meta.glob(...))` skip the imports. `call.target` must already be visited. */
export function isObjectKeysCall(symbols: Lasting<Pinned<AstSymbol>[]>, call: Pinned<Call>): boolean {
  const data = call.target.data;
  if (data.kind !== AstExprDataKind.EDot) return false;
  const dot = data.value;
  const data2 = storeRefAsPtr<Pinned<Dot>>(dot)!.target.data;
  if (data2.kind !== AstExprDataKind.EIdentifier) return false;
  const object = data2.value;
  const symbolsObject = symbols[refInnerIndex(object)];
  return (
    storeStrEq_267(storeRefAsPtr<Pinned<Dot>>(dot)!.name, letters("keys")) &&
    symbolsObject.kind === Kind.Unbound &&
    isText(symbolsObject.originalName, "Object")
  );
}

function dot(target: Expr, name: Bytes): Expr {
  "use inline";
  return Expr.init(
    pinned(
      new Dot(
        target,
        name,
        target.loc,
        /* optionalChain */ null,
        /* canBeRemovedIfUnused */ false,
        /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* isImportPropertyUse */ false,
      ),
    ),
    target.loc,
    ownIntoDataStore,
  );
}

function thenExport(import_: Expr, parameter: AstRef, name: Bytes): Expr {
  const namespace = Expr.init<AstEIdentifier>(identifierInit(parameter), import_.loc, identifierIntoDataStore);
  const target = dot(import_, letters("then"));
  const args = pinned(vecInitOne2(arrow([parameter], dot(namespace, name))));
  return Expr.init(
    pinned(
      new Call(
        target,
        args.moved(),
        /* optionalChain */ null,
        CallKind.AsPrinted,
        /* closeParenLoc */ LOC_EMPTY,
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* wasJsxElement */ false,
      ),
    ),
    import_.loc,
    ownIntoDataStore,
  );
}

export function dependsOnMoreThanSource<TS extends boolean>(self: P<TS, false>): boolean {
  "use inline";
  const holds =
    self.macroCallCount !== 0 ||
    self.importMetaGlobUse === ImportMetaGlobUse.Called ||
    self.importMetaGlobUse === ImportMetaGlobUse.ImportedEagerly ||
    self.importMetaGlobUse === ImportMetaGlobUse.Expanded;
  return holds;
}

export function didParseImportMetaProperty<TS extends boolean, SCAN extends boolean>(self: P<TS, SCAN>, name: Bytes): void {
  "use cold";
  if (isText(name, "glob")) {
    const token = self.lexer.token;
    if (token === T.TEquals || token === T.TQuestionQuestionEquals || token === T.TBarBarEquals || token === T.TAmpersandAmpersandEquals) {
      self.importMetaGlobUse = ImportMetaGlobUse.Assigned;
    }
  }
}

/** Must run before `call` is visited, because afterwards `import.meta["glob"]()` looks the same. */
export function isImportMetaGlobCall<TS extends boolean>(self: P<TS, false>, call: Pinned<Call>): boolean {
  if (!(
    self.options.importMetaGlob !== null &&
    self.importMetaGlobUse !== ImportMetaGlobUse.Assigned &&
    !self.isRevisitForSubstitution &&
    !self.isControlFlowDead &&
    call.optionalChain === null &&
    isImportMetaGlob(call.target)
  ))
    return false;
  const localkey = LEFT_AS_WRITTEN();
  return !localkey.value;
}

/** Must run before `call` is visited, since `bun run` and `bun build` fold and inline different things into literals. */
export function readImportMetaGlobCall<TS extends boolean>(
  self: P<TS, false>,
  call: Pinned<Call>,
  loc: Loc,
): Pinned<Literals> | ThrownInvalid {
  "use cold";
  let arguments_: Pinned<Literals> | ThrownInvalid;
  try {
    arguments_ = new Arguments(pLog(self), self.source).read(call, loc);
  } catch (e) {
    if (!(e instanceof ThrownInvalid)) throw e;
    arguments_ = e;
  }
  const box = boxed(arguments_);
  return box.value;
}

function importMetaGlobThrows<TS extends boolean>(self: P<TS, false>, message: Bytes, loc: Loc): Expr {
  const typeError = unfailing(() => findSymbol(self, loc, letters("TypeError")), ThrownJsParserErrorError).ref;
  return throwingFunction(typeError, allocSliceCopy2(message), loc);
}

/** `e` must already be visited. A call that can't be expanded throws a TypeError when it's reached. */
export function expandImportMetaGlob<TS extends boolean>(
  self: P<TS, false>,
  e: Ref<Expr>,
  arguments_: Pinned<Literals> | ThrownInvalid,
  onlyKeys: boolean,
): void {
  return unlessPutOff(() => {
    const data = e.value.data;
    const host = self.options.importMetaGlob;
    if (!(data.kind === AstExprDataKind.ECall && host !== null)) return;
    const call = data.value;
    // A define may have replaced the target.
    if (!isImportMetaGlob(storeRefAsPtr<Pinned<Call>>(call)!.target)) return;
    const loc = e.value.loc;
    const isBundling = self.options.bundle;
    const finder = pinned(new Arguments(pLog(self), self.source));
    const expansion = !(arguments_ instanceof ThrownInvalid)
      ? caught((): Pinned<Expansion> => finder.expand(arguments_, loc, host, isBundling), ThrownInvalid)
      : new ThrownInvalid(arguments_.error);
    record(loc, onlyKeys, expansion);
    if (expansion instanceof ThrownInvalid) {
      const invalid = expansion.error;
      finder.warn(invalid.loc, asUtf8(invalid.message));
      const other = self.importMetaGlobUse;
      self.importMetaGlobUse = importMetaGlobUseCmp(ImportMetaGlobUse.Called, other) < 0 ? other : ImportMetaGlobUse.Called;
      const next = importMetaGlobThrows(self, invalid.message, invalid.loc);
      storeRefAsPtr<Pinned<Call>>(call)!.target = next;
      return;
    }
    const hasImports = expansion.eager && !onlyKeys && expansion.entries.length !== 0;
    const other = self.importMetaGlobUse;
    const importMetaGlobUse = hasImports ? ImportMetaGlobUse.ImportedEagerly : ImportMetaGlobUse.Expanded;
    self.importMetaGlobUse = importMetaGlobUseCmp(importMetaGlobUse, other) < 0 ? other : importMetaGlobUse;
    const properties = pinned(astAllocVec<Pinned<Property>>());
    properties.reserve(expansion.entries.length);
    const all = expansion.entries.all();
    for (const [key, path] of all) {
      const value = onlyKeys ? Expr.init<ENumber>(newNumber(0), loc, numberIntoDataStore) : importMetaGlobValue(self, expansion, path, loc);
      const key2 = Expr.init(pinned(EString.init(key)), loc, ownIntoDataStore);
      vecAppend2(
        properties,
        pinned(
          new Property(
            /* initializer */ null,
            PropertyKind.Normal,
            /* flags */ PROPERTY_NONE,
            /* classStaticBlock */ null,
            /* tsDecorators */ [],
            key2,
            value,
            { kind: MetadataKind.MNone },
          ),
        ),
      );
    }
    e.value = Expr.init(
      new EObject(
        properties.moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        /* isSingleLine */ false,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBraceLoc */ LOC_EMPTY,
      ),
      loc,
      ownIntoDataStore,
    );
    // CommonJS is only known after the visit pass, which takes an unused object literal apart but leaves a call alone.
    if (hasImports && self.options.features.commonjsAtRuntime && self.esmExportKeyword.len === 0 && self.topLevelAwaitKeyword.len === 0) {
      const target = arrow([], e.value);
      e.value = Expr.init(
        pinned(
          new Call(
            target,
            /* args */ astAllocVec<Expr>(),
            /* optionalChain */ null,
            CallKind.AsPrinted,
            /* closeParenLoc */ LOC_EMPTY,
            /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* wasJsxElement */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
      self.importMetaGlobEagerCalls.push(e.value);
      return;
    }
  });
}

export function rejectEagerImportMetaGlobs<TS extends boolean>(self: P<TS, false>): void {
  for (const stmt of self.importMetaGlobImports.drainFrom(0)) {
    const data = stmt.data;
    if (data.kind === AstStmtDataKind.SImport) {
      const import_ = data.value;
      const ref = new Ref<ImportRecordList>(self.importRecords);
      const result = importRecordListItemsMut(ref);
      self.importRecords = ref.value;
      const at = storeRefAsPtr<Pinned<AstSImport>>(import_)!.importRecordIndex;
      result[at].flags = (result[at].flags | FLAGS_IS_UNUSED) >>> 0;
    }
  }
  const calls = pinned(self.importMetaGlobEagerCalls.taken());
  for (const call of calls.all()) {
    const data = call.data;
    if (data.kind === AstExprDataKind.ECall) {
      const eager = data.value;
      const next = importMetaGlobThrows(self, THE_IMPORT_META, call.loc);
      storeRefAsPtr<Pinned<Call>>(eager)!.target = next;
    }
  }
  if (self.importMetaGlobUse === ImportMetaGlobUse.ImportedEagerly) {
    self.importMetaGlobUse = ImportMetaGlobUse.Called;
  }
}

/** `import.meta.glob = () => { throw ... }`, so `typeof import.meta.glob` is "function" as in Vite. */
export function importMetaGlobDefinition<TS extends boolean>(self: P<TS, false>): Stmt | null {
  if (
    self.options.bundle ||
    !(self.importMetaGlobUse === ImportMetaGlobUse.ImportedEagerly || self.importMetaGlobUse === ImportMetaGlobUse.Expanded)
  )
    return null;
  const loc = LOC_EMPTY;
  const function_ = importMetaGlobThrows(self, IMPORT_META_GLOB, loc);
  return Stmt.alloc(
    pinned(new SExpr(Expr.assign(dot(Expr.init(new ImportMeta(), loc, ownIntoDataStore), letters("glob")), function_), false)),
    loc,
  );
}

function importMetaGlobValue<TS extends boolean>(self: P<TS, false>, expansion: Pinned<Expansion>, path: Bytes, loc: Loc): Expr {
  if (expansion.eager) return importMetaGlobStaticImport(self, expansion, path, loc);
  const importCall = expansion.importCall(path, loc);
  const specifier = importCall[0];
  const state = pinned(importCall[1].copy());
  let import_ = transposeImport(self, specifier, state);
  if (expansion.import_.length !== 0) {
    // Record the export as used, or the bundler tree-shakes it out of the `import()`.
    const data = import_.data;
    if (data.kind === AstExprDataKind.EImport) {
      const import_ = data.value;
      const observed = self.importItemsForNamespace.getMut(storeRefAsPtr<Pinned<AstEImport>>(import_)!.namespaceRef);
      if (observed !== null) {
        const ref_ = REF_NONE;
        observed.put(expansion.import_, new LocRef(loc, ref_));
        handleOom2(true);
        noteTrackedNamespaceUse(self, storeRefAsPtr<Pinned<AstEImport>>(import_)!.namespaceRef);
      }
    }
    const parameter = newSymbol(self, Kind.Other, letters("m"));
    declareTempVar(self, parameter);
    recordUsage(self, parameter);
    import_ = thenExport(import_, parameter, expansion.import_);
  }
  return arrow([], import_);
}

function importMetaGlobStaticImport<TS extends boolean>(self: P<TS, false>, expansion: Pinned<Expansion>, path: Bytes, loc: Loc): Expr {
  const name = expansion.import_;
  const importRecordIndex = addImportRecord(self, ImportKind.Stmt, expansion.pathLoc, path);
  const loader = expansion.loader;
  const next = loader !== null ? loader[0] : null;
  const ref = new Ref<ImportRecordList>(self.importRecords);
  const result = importRecordListItemsMut(ref);
  self.importRecords = ref.value;
  result[importRecordIndex].loader = next;
  const s = ArenaString.newIn();
  s.writeStr(`import_${displayed(PathName.init(path).fmtIdentifier())}`)!;
  const namespaceName = bytesNear(s.intoBumpStr());
  const namespaceName2 = name.length === 0 ? tempVarName(self, namespaceName) : namespaceName;
  const namespaceRef = newSymbol(self, Kind.Other, namespaceName2);
  vecAppend<AstRef>(moduleScopeMut(self).generated, namespaceRef);
  const import_ = pinned(
    new AstSImport(
      namespaceRef,
      /* defaultName */ null,
      /* items */ [],
      /* starNameLoc */ LOC_EMPTY,
      importRecordIndex,
      /* isSingleLine */ true,
      /* phaseDefer */ false,
    ),
  );
  let value: Expr;
  if (name.length === 0) {
    import_.starNameLoc = loc;
    recordUsage(self, namespaceRef);
    value = newExpr(self, identifierInit(namespaceRef), loc, identifierIntoDataStore);
  } else {
    const s2 = ArenaString.newIn();
    s2.writeStr(`${displayed(PathName.init(path).fmtIdentifier())}_${displayed(fmtIdentifier(name))}`)!;
    const localName = bytesNear(s2.intoBumpStr());
    const localName2 = tempVarName(self, localName);
    const ref_ = newSymbol(self, Kind.Other, localName2);
    vecAppend<AstRef>(moduleScopeMut(self).generated, ref_);
    self.isImportItem.insertTrue(ref_, true, autoHashContextCtxEql_AstRef);
    if (self.options.features.hotModuleReloading) {
      const next = astBox_NamespaceAlias(
        new NamespaceAlias(namespaceRef, /* alias */ name, /* wasOriginallyPropertyAccess */ false, importRecordIndex),
      );
      self.symbols.room[refInnerIndex(ref_)].namespaceAlias = next;
    }
    import_.items = allocSliceFillIter2([
      new ClauseItem(/* alias */ name, loc, /* name */ new LocRef(loc, ref_), /* originalName */ localName2),
    ]);
    recordUsage(self, ref_);
    value = newExpr(self, newImportIdentifier(ref_, false), loc, importIdentifierIntoDataStore);
  }
  self.importMetaGlobImports.push(pS(self, import_, loc));
  return value;
}

export class ThrownInvalid {
  constructor(readonly error: Invalid) {}
}

export class ThrownInvalidImportMetaGlob {
  constructor(readonly error: InvalidImportMetaGlob) {}
}
