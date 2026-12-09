"use on demand";
import { Buf, bytesOf16, bytesOf32, fourBytes, lendRoom, oneByte, repeated, takeRoomBack, utf8Of, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf, cut, isSame, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, isSomeAnd, unreachable } from "../../rust/core.ts";
import { numberAbs, numberIsFinite, numberIsInfinite, numberIsSignNegative, shownFloat64 } from "../../rust/formatting.ts";
import { u64OfFloat, usizeOf } from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { saturatingMulUsize } from "../../rust/rare.ts";
import { Records } from "../../rust/records.ts";
import { Pulled, type SliceOf, Vec, pinned, roomy, sortPart, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, floatOf, int, letters, rawEquals, subarray, u64 } from "dough";
import type { Ast, CommonJSNamedExport } from "../ast/ast-result.ts";
import { BKind, BObject, Property as AstBProperty } from "../ast/b.ts";
import { indexIsValid } from "../ast/base.ts";
import { Binding } from "../ast/binding.ts";
import { charFreqCompile } from "../ast/char-freq.ts";
import {
  type ArrayJSON,
  type Arrow,
  type Await,
  type BigInt,
  type Binary,
  type Call,
  CallKind,
  CallUnwrap,
  type CommonJSExportIdentifier,
  CommonJSExportIdentifierBase,
  type Dot,
  type EArray,
  type EFunction,
  type EObject,
  type ERegExp,
  EString,
  type Flattened,
  FlattenedKind,
  type Identifier as AstEIdentifier,
  type If as AstEIf,
  type Import as AstEImport,
  type ImportIdentifier,
  type Index,
  type InlinedEnum,
  type JsonValue,
  JsonValueKind,
  type New,
  type ObjectJSON,
  SpecialKind,
  type Spread,
  Template,
  type TemplateContents,
  TemplateContentsKind,
  TemplatePart,
  type TemplateTag,
  UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS,
  UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER,
  type Unary,
  Undefined,
  type Yield,
  commonJSExportIdentifierBase,
  identifierCanBeRemovedIfUnused,
  identifierMustKeepDueToWithStmt,
  newImportIdentifier,
  newNumber,
  templateContentsCooked,
  tomlDateTimeKindTemporalClass,
} from "../ast/e.ts";
import {
  type Data as AstExprData,
  DataKind as AstExprDataKind,
  EXPR_EMPTY,
  Expr,
  dataAsEString,
  dataEFunction,
  importIdentifierIntoDataStore,
} from "../ast/expr.ts";
import {
  type Arg,
  type Class as AstGClass,
  type Comment,
  type Decl,
  type Fn,
  type NamespaceAlias,
  type Property as AstGProperty,
  PropertyKind,
} from "../ast/g.ts";
import {
  FLAGS_CONTAINS_IMPORT_STAR,
  FLAGS_CROSS_CHUNK_REQUIRE,
  FLAGS_CROSS_CHUNK_REQUIRE_DEFAULT,
  FLAGS_HANDLES_IMPORT_ERRORS,
  FLAGS_IMPORTS_CHUNK,
  FLAGS_NAMESPACE_UNUSED,
  FLAGS_PHASE_DEFER,
  FLAGS_WAS_ORIGINALLY_REQUIRE,
  FLAGS_WAS_UNRESOLVED,
  FLAGS_WRAP_WITH_TO_COMMONJS,
  FLAGS_WRAP_WITH_TO_ESM,
  type ImportRecord,
  Tag as AstImportRecordTag,
} from "../ast/import-record.ts";
import {
  type AstRef,
  FlagsFunction,
  ImportKind,
  Indentation,
  IndentationCharacter,
  LOC_EMPTY,
  type Loc,
  Property as AstProperty,
  REF_NONE,
  type Source,
  importKindIsCommonJs,
  locIsEmpty,
  locToNullable,
  refDefault,
  refEq,
  refEql,
  refHash,
  refIsEmpty,
  refIsSourceContentsSlice,
  refIsValid,
} from "../ast/index.ts";
import { isIdentifierContinue, isLatin1IdentifierU16 } from "../ast/lexer-tables.ts";
import { Loader } from "../ast/loader.ts";
import {
  AssignTarget,
  type ClauseItem,
  ExportsKind,
  ImportItemStatus,
  type InlinedEnumValueDecoded,
  InlinedEnumValueDecodedKind,
  type NamedExport,
  OptionalChain,
  type Part,
  StmtOrExprKind,
  storeRefAsPtr,
  storeRefFrom,
  storeRefFromBump,
  storeRefGet,
  storeRefGet2,
} from "../ast/nodes.ts";
import {
  Code,
  Level,
  type Op,
  TABLE,
  codeIsLeftAssociative,
  codeIsPrefix,
  codeIsRightAssociative,
  codeUnaryAssignTarget,
  levelGte,
  levelSub,
  tableGetPtrConst,
} from "../ast/op.ts";
import {
  type Block,
  type Break,
  type Class as AstSClass,
  type Continue,
  type DoWhile,
  type ExportClause,
  type ExportDefault,
  type ExportFrom,
  type ExportStar,
  type For,
  type ForIn,
  type ForOf,
  type If as AstSIf,
  type Import as AstSImport,
  Kind as AstSKind,
  type Label,
  type Local,
  type Return,
  type SExpr,
  type SFunction,
  type Switch,
  type Throw,
  type Try,
  type While,
  type With,
  kindIsUsing,
} from "../ast/s.ts";
import type { Scope } from "../ast/scope.ts";
import {
  type Data as AstStmtData,
  DataKind as AstStmtDataKind,
  FromFrom,
  type Stmt,
  Tag as AstStmtTag,
  dataSExpr,
  dataSImport,
  dataTag,
  tagIsExportLike,
} from "../ast/stmt.ts";
import { type AstSymbol, AstSymbolMap, Kind as AstSymbolKind } from "../ast/symbol.ts";
import { Target, targetIsBun } from "../ast/target.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { SAME_TARGET_BECOMES_DESTRUCTURING } from "../bun-core/feature-flags.ts";
import { hex2Upper, itoa, pow10Exp1e4To1e9 } from "../bun-core/fmt.ts";
import { handleOom } from "../bun-core/global.ts";
import {
  appendWith_U8UnitFn,
  encodeWtf8Rune,
  isAllAscii,
  u16GetSupplementary,
  u16IsLead,
  wtf8ByteSequenceLengthWithInvalid,
} from "../bun-core/index.ts";
import { isIdentifier, isIdentifierUtf16 } from "../bun-core/string/identifier.ts";
import {
  Cursor,
  NewCodePointIterator,
  contains,
  containsNonBmpCodePointOrIsInvalidIdentifier,
  firstNonAscii,
  immutableIndexOfChar,
  indexOfNeedsEscapeForJavaScriptString,
  utf16EqlString,
} from "../bun-core/string/immutable.ts";
import { decodeWtf8RuneT } from "../bun-core/string/immutable/unicode.ts";
import {
  FIRST_ASCII,
  FIRST_HIGH_SURROGATE,
  LAST_ASCII,
  LAST_LOW_SURROGATE,
  bmpEscape,
  surrogatePairEscape,
} from "../bun-core/string/index.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { type StackCheck, genericIndexOptionalIsSome, vecWriteAll } from "../bun-core/util.ts";
import type { ArrayHashMap, StringArrayHashMap, StringHashMap } from "../collections/array-hash-map.ts";
import type { MultiArrayList } from "../collections/index.ts";
import { vecSlice } from "../collections/vec-ext.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext14,
  OfAutoHashContext15,
  OfAutoHashContext27,
  autoHashContextCtxEql_StringID,
  autoHashContextCtxHash_StringID,
} from "../collections/zig-hash-map.ts";
import { vecU8WriteAll } from "../common/answers.ts";
import { type OfBytes3, OfI32 } from "../common/manuals.ts";
import { copied64I32, filled64I32 } from "../common/members.ts";
import { INIT_TABLE } from "../common/tables.ts";
import { ownIntoDataStore, ownWriteAll, ownWriteAllBytes } from "../common/traits.ts";
import { ErrorKind, type JsPrinterErrorError, ThrownJsPrinterErrorError, errorFrom } from "./error.ts";
import { MinifyRenamer, Renamer, StableSymbolCount, computeInitialReservedNames, computeReservedNamesForScope } from "./renamer.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { slice16, slice16ForQuotes } from "../model/ast/e.ts";
import { Write } from "../model/core/fmt.ts";
import { writeWtf8AsUtf16le } from "../model/core/string/immutable.ts";
import { init, isSafeToRecurse, withAtMost } from "../model/core/util.ts";
import { Format as BundleEnumsFormat, ModuleType } from "../options-types/bundle-enums.ts";
import { type Chunk, LineOffsetTablesKind, NewBuilder, SourceMapFormat } from "../sourcemap/chunk.ts";
import { SourceMapState } from "../sourcemap/index.ts";
import type { LineOffsetTable } from "../sourcemap/line-offset-table.ts";
import type { OneShotHasher } from "../wyhash/index.ts";

export abstract class OnSourceMapChunk {
  abstract onSourceMapChunk(
    a: Pinned<Chunk>,
    b: Pinned<Source>,
    c: Pinned<MutableString>,
    d: Pinned<ModuleInfo> | null,
  ): true | ThrownJsPrinterErrorError;
}

export abstract class RequireOrImportMetaSource {
  abstract requireOrImportMetaForSource(a: u32, b: boolean): RequireOrImportMeta;
}

export class CellOptionChunkAsOnSourceMapChunk extends OnSourceMapChunk {
  constructor(readonly it: Gc<Ref<Pinned<Chunk> | null>>) {
    super();
  }

  onSourceMapChunk(
    a: Pinned<Chunk>,
    b: Pinned<Source>,
    c: Pinned<MutableString>,
    d: Pinned<ModuleInfo> | null,
  ): true | ThrownJsPrinterErrorError {
    this.it.value = a;
    return true;
  }
}

class FmtAdapterAsWrite_2 extends Write {
  constructor(readonly it: Pinned<FmtAdapter>) {
    super();
  }

  writeStr(a: string): true | null {
    return this.it.writeStr(a);
  }

  writeChar(a: u32): true | null {
    return this.it.writeStr(utf8Of(a));
  }

  writeFmt(a: string): true | null {
    return this.it.writeStr(a);
  }
}

const LEN_TABLE: Inline<Lasting<usize[]>, 8> = [4, 4, 4, 4, 4, 3, 2, 4];

export function getValueOfPrintResult(printResult: PrintResult): PrintResultSuccess {
  switch (printResult.kind) {
    case PrintResultKind.Result:
      return printResult.value;
    default:
      unreachable();
  }
}

export function modulePhaseEq(self: ModulePhase, other: ModulePhase): boolean {
  return self === other;
}

function printArgPrintInto<T extends PrintArg>(self: T, w: Pinned<Writer>): void {
  "use inline";
  if (self instanceof Uint8Array) return u8sPrintInto_MutJsPrinterWriterBufferWriter(self, w);
  if (typeof self === "number") return u8PrintInto_MutJsPrinterWriterBufferWriter(self, w);
  unreachable();
}

type PrintArg = Bytes | u8;

/**
 * Local stand-in for `Encoding` that derives `ConstParamTy` so it can
 * be used as a const-generic parameter (`const ENCODING: Encoding`). The variant set is
 * identical; convert at the boundary if a `strings::Encoding` is ever needed.
 */
export const enum Encoding {
  Ascii,
  Utf8,
  Latin1,
  Utf16,
}

/**
 * Every record kind carries one trailing bitcast-`FetchParameters` slot
 * after its `StringID` payload.
 */
export const enum RecordKind {
  /** module_name, import_name, local_name, fetch_parameters */
  ImportInfoSingle,
  /** module_name, import_name, local_name, fetch_parameters */
  ImportInfoSingleTypeScript,
  /** module_name, import_name = '*', local_name, fetch_parameters */
  ImportInfoNamespace,
  /** export_name, import_name, module_name, fetch_parameters */
  ExportInfoIndirect,
  /** export_name, local_name, padding, fetch_parameters (for local => indirect conversion) */
  ExportInfoLocal,
  /** export_name, module_name, fetch_parameters */
  ExportInfoNamespace,
  /** module_name, fetch_parameters */
  ExportInfoStar,
  /**
   * module_name, import_name = '*', local_name, fetch_parameters
   *
   * `import defer * as ns from "mod"` — same payload as
   * `ImportInfoNamespace` but the resulting `ImportEntry` carries
   * `ModulePhase.Defer`.
   */
  ImportInfoNamespaceDefer,
}

/** `StringID` slots the record occupies in `ModuleInfo.buffer` (part of the serialized format). */
export function recordKindLen(self: RecordKind): usize {
  return LEN_TABLE[self];
}

/**
 * Kept as plain bools for ergonomic field access
 * (`mi.flags.contains_import_meta = true`); bitcast at the (de)serialize boundary.
 */
class Flags implements Value {
  constructor(
    public containsImportMeta: boolean,
    readonly isTypescript: boolean,
    public hasTla: boolean,
  ) {}

  copy(): Flags {
    return new Flags(this.containsImportMeta, this.isTypescript, this.hasTla);
  }

  toByte(this: Pinned<Flags>): u8 {
    "use inline";
    return bitOf(this.containsImportMeta) | (bitOf(this.isTypescript) << 1) | (bitOf(this.hasTla) << 2);
  }
}
/** Index into `ModuleInfo`'s interned-string table. Two reserved sentinels. */
export type StringID = u32;

const STRING_ID_STAR_DEFAULT: StringID = 0xffffffff;
export const STRING_ID_STAR_NAMESPACE: StringID = 0xffffffff - 1;

/** Open `u32` range — non-reserved values bitcast to `StringID`. */
type FetchParameters = u32;

export const FETCH_PARAMETERS_None: FetchParameters = 0xffffffff;
export const FETCH_PARAMETERS_Javascript: FetchParameters = 0xffffffff - 1;
export const FETCH_PARAMETERS_Webassembly: FetchParameters = 0xffffffff - 2;
export const FETCH_PARAMETERS_Json: FetchParameters = 0xffffffff - 3;

function fetchParametersHostDefined(value: StringID): FetchParameters {
  return value;
}

/**
 * JSC `ScriptFetchParameters::Type` value. `null` maps to `JavaScript`
 * (NodesAnalyzeModule's no-attribute default). JSC's `Text` (4) is never
 * produced: with BUN_JSC_ADDITIONS `type: "text"` is host-defined like
 * every other non-json/wasm type. Pinned by the static_asserts in
 * BunAnalyzeTranspiledModule.cpp.
 */
export function fetchParametersToScriptFetchParametersType(self: FetchParameters): u8 {
  "use inline";
  if (self === FETCH_PARAMETERS_None || self === FETCH_PARAMETERS_Javascript) return 1;
  if (self === FETCH_PARAMETERS_Webassembly) return 2;
  if (self === FETCH_PARAMETERS_Json) return 3;
  return 5;
}

export function modulePhaseHash_177(self: ModulePhase, state: Pinned<OneShotHasher>): void {
  "use inline";
  state.writeU8(self);
}

/**
 * `AbstractModuleRecord::ModulePhase` — only `Evaluation` and `Defer`
 * exist. Stored as a `u8` parallel to `requestedModulesKeys` so the
 * serialized format stays dense.
 */
export const enum ModulePhase {
  Evaluation,
  Defer,
}

/**
 * Borrowing view over a finalized/serialized `ModuleInfo`.
 * Built on demand
 * (`ModuleInfo.asDeserialized`) or borrows from an owned byte buffer
 * (`ModuleInfoDeserializedOwned::asRef`).
 */
class ModuleInfoDeserialized implements Value {
  constructor(
    readonly stringsBuf: Bytes,
    readonly stringsLens: Lasting<u32[]>,
    readonly requestedModulesKeys: Lasting<StringID[]>,
    readonly requestedModulesValues: Lasting<FetchParameters[]>,
    readonly requestedModulesPhases: Lasting<ModulePhase[]>,
    readonly buffer: Lasting<StringID[]>,
    readonly recordKinds: Lasting<RecordKind[]>,
    readonly flags: Inline<Pinned<Flags>>,
  ) {}

  /** Self-contained form: this module's own string table, then its body. */
  serialize(this: Pinned<ModuleInfoDeserialized>, w: Pinned<Buf>): true | null {
    let offset: usize = 0;
    const all = this.stringsLens;
    const strings = pinned(new Vec<Bytes>());
    strings.reserve(all.length);
    for (const item of all) {
      const s = cut(this.stringsBuf, offset, offset + item);
      offset += item;
      strings.push(s);
    }
    if (serializeStringTable(w, new Pulled<Bytes>(strings.all())) === null) return null;
    return this.serializeBody(w, this.stringsLens.length, id => id);
  }

  /**
   * Body wire format (little-endian), ids index a string table
   * of `tableCount` strings through `tableId`:
   *
   * ```text
   * u8   flags
   * u8   id width W ∈ {1,2,4}, sized for table_count + 2 sentinels
   * u8   0, 0
   * u32  requested-module count, u32 record count
   * u8   × records:    kind | fetch-kind << 3 | same-name << 6
   * u8   × requested:  phase | fetch-kind << 1
   * uW…  per requested module: specifier [, host-defined type]
   * uW…  per record: its string ids [, host-defined type]
   * ```
   *
   * fetch-kind 0..=3 is None / JavaScript / WebAssembly / JSON and 4 means
   * a host-defined type id follows. `STAR_NAMESPACE` / `STAR_DEFAULT` are
   * written as `tableCount` / `table_count + 1`. Slots the kind implies
   * (`*` for a namespace import, `ExportInfoLocal`'s padding, the fetch
   * parameter itself) are not written; `same-name` elides an import's
   * local name when it equals the import name.
   * `analyze_transpiled_module` (`Body` / `IdCursor`) reads
   * this in place when building the `JSModuleRecord`.
   */
  serializeBody(this: Pinned<ModuleInfoDeserialized>, w: Pinned<Buf>, tableCount: u32, tableId: (a: u32) => u32): true | null {
    const idWidth = intWidth((tableCount + 1) >>> 0);
    const shape = (kind: RecordKind, data: Lasting<StringID[]>): [Lasting<StringID[]>, FetchParameters, boolean, boolean] => {
      switch (kind) {
        case RecordKind.ImportInfoSingle:
        case RecordKind.ImportInfoSingleTypeScript:
          // (ids written, fetch parameters, elide slot 1, elide slot 2)
          return [subarray(data, 0, 3), data[3], false, data[1] === data[2]];
        case RecordKind.ImportInfoNamespace:
        case RecordKind.ImportInfoNamespaceDefer:
          return [subarray(data, 0, 3), data[3], true, false];
        case RecordKind.ExportInfoIndirect:
          return [subarray(data, 0, 3), data[3], false, false];
        case RecordKind.ExportInfoLocal:
          return [subarray(data, 0, 2), FETCH_PARAMETERS_None, false, false];
        case RecordKind.ExportInfoNamespace:
          return [subarray(data, 0, 2), data[2], false, false];
        default:
          return [subarray(data, 0, 1), data[1], false, false];
      }
    };
    if (vecU8WriteAll(w, fourBytes(this.flags.toByte(), idWidth, 0, 0)) === null) return null;
    if (vecU8WriteAll(w, bytesOf32(this.requestedModulesKeys.length)) === null) return null;
    if (vecU8WriteAll(w, bytesOf32(this.recordKinds.length)) === null) return null;
    let i: usize = 0;
    for (const recordKind of this.recordKinds) {
      const data = subarray(this.buffer, i, i + recordKindLen(recordKind));
      i += recordKindLen(recordKind);
      const [, fetch, , sameName]: [Lasting<StringID[]>, FetchParameters, boolean, boolean] = shape(recordKind, data);
      const x = vecU8WriteAll(
        w,
        oneByte(
          recordKind |
            (((fetch === FETCH_PARAMETERS_None
              ? 0
              : fetch === FETCH_PARAMETERS_Javascript
                ? 1
                : fetch === FETCH_PARAMETERS_Webassembly
                  ? 2
                  : fetch === FETCH_PARAMETERS_Json
                    ? 3
                    : 4) <<
              3) &
              255) |
            (bitOf(sameName) << 6),
        ),
      );
      if (x === null) return null;
    }
    const requestedModulesValues = this.requestedModulesValues;
    const requestedModulesPhases = this.requestedModulesPhases;
    const count = Math.min(requestedModulesValues.length, requestedModulesPhases.length);
    for (let i2 = 0; i2 < count; i2++) {
      const value = requestedModulesValues[i2];
      const phase = requestedModulesPhases[i2];
      const x = vecU8WriteAll(
        w,
        oneByte(
          phase |
            (((value === FETCH_PARAMETERS_None
              ? 0
              : value === FETCH_PARAMETERS_Javascript
                ? 1
                : value === FETCH_PARAMETERS_Webassembly
                  ? 2
                  : value === FETCH_PARAMETERS_Json
                    ? 3
                    : 4) <<
              1) &
              255),
        ),
      );
      if (x === null) return null;
    }
    const requestedModulesKeys = this.requestedModulesKeys;
    const requestedModulesValues2 = this.requestedModulesValues;
    const count2 = Math.min(requestedModulesKeys.length, requestedModulesValues2.length);
    for (let i2 = 0; i2 < count2; i2++) {
      const key = requestedModulesKeys[i2];
      const value = requestedModulesValues2[i2];
      const x = put(
        w,
        idWidth,
        key === STRING_ID_STAR_NAMESPACE ? tableCount : key === STRING_ID_STAR_DEFAULT ? (tableCount + 1) >>> 0 : tableId(key),
      );
      if (x === null) return null;
      if (
        (value === FETCH_PARAMETERS_None
          ? 0
          : value === FETCH_PARAMETERS_Javascript
            ? 1
            : value === FETCH_PARAMETERS_Webassembly
              ? 2
              : value === FETCH_PARAMETERS_Json
                ? 3
                : 4) === 4
      ) {
        const x = put(
          w,
          idWidth,
          value === STRING_ID_STAR_NAMESPACE ? tableCount : value === STRING_ID_STAR_DEFAULT ? (tableCount + 1) >>> 0 : tableId(value),
        );
        if (x === null) return null;
      }
    }
    let i2: usize = 0;
    for (const recordKind of this.recordKinds) {
      const data = subarray(this.buffer, i2, i2 + recordKindLen(recordKind));
      i2 += recordKindLen(recordKind);
      const [ids, fetch, skip, stringIDsSkip] = shape(recordKind, data);
      for (let slot = 0; slot < ids.length; slot++) {
        const s = ids[slot];
        if ((skip && slot === 1) || (stringIDsSkip && slot === 2)) continue;
        if (
          put(
            w,
            idWidth,
            s === STRING_ID_STAR_NAMESPACE ? tableCount : s === STRING_ID_STAR_DEFAULT ? (tableCount + 1) >>> 0 : tableId(s),
          ) === null
        )
          return null;
      }
      if (
        (fetch === FETCH_PARAMETERS_None
          ? 0
          : fetch === FETCH_PARAMETERS_Javascript
            ? 1
            : fetch === FETCH_PARAMETERS_Webassembly
              ? 2
              : fetch === FETCH_PARAMETERS_Json
                ? 3
                : 4) === 4
      ) {
        const x = put(
          w,
          idWidth,
          fetch === STRING_ID_STAR_NAMESPACE ? tableCount : fetch === STRING_ID_STAR_DEFAULT ? (tableCount + 1) >>> 0 : tableId(fetch),
        );
        if (x === null) return null;
      }
    }
    return true;
  }
}

/**
 * Width in bytes of a run of integers: the smallest of 1, 2, 4 that holds
 * the largest value.
 */
function intWidth(maxValue: u32): u8 {
  "use inline";
  if (maxValue <= 255) return 1;
  if (maxValue <= 0xffff) return 2;
  return 4;
}

function put(w: Pinned<Buf>, width: u8, v: u32): true | null {
  "use inline";
  if (width === 1) return vecU8WriteAll(w, oneByte(v & 255));
  if (width === 2) return vecU8WriteAll(w, bytesOf16(v & 0xffff));
  return vecU8WriteAll(w, bytesOf32(v));
}

/**
 * A self-contained record's strings, as `WTF::StringImpl` bodies:
 *
 * ```text
 * u8   offset width W ∈ {1,2,4}; u8 0, 0, 0
 * u32  count
 * uW   × (count + 1): byte offset of each string's record within the blob, then the blob length
 * u8   0 if needed to start the blob at an even offset
 * blob: per string, u8 is8Bit then the characters: Latin-1 bytes, or UTF-16LE units starting at
 *       the next even blob offset
 * ```
 */
function serializeStringTable(w: Pinned<Buf>, strings: Pulled<Bytes>): true | null {
  const count = strings.left();
  const offsets = pinned(roomy<u32>(count + 1));
  const blob = pinned(new Buf());
  while (!!strings.has()) {
    const wtf8 = strings.take();
    offsets.push(blob.length >>> 0);
    const firstNonAscii2 = firstNonAscii(wtf8);
    if (firstNonAscii2 === null) {
      blob.push(1);
      blob.add(wtf8);
      continue;
    }
    blob.push(0);
    if (!(blob.length % 2 === 0)) blob.push(0);
    blob.reserve(2 * wtf8.length);
    const ascii = cut(wtf8, 0, firstNonAscii2);
    const rest = cut(wtf8, firstNonAscii2);
    for (const part of ascii) {
      const all: Lasting<u8[]> = [part, 0];
      for (const item of all) blob.push(item);
    }
    appendWith_U8UnitFn(blob, USIZE_MAX, spare => {
      writeWtf8AsUtf16le(rest, spare);
    });
  }
  offsets.push(blob.length >>> 0);
  const width = intWidth(blob.length >>> 0);
  if (vecU8WriteAll(w, fourBytes(width, 0, 0, 0)) === null) return null;
  if (vecU8WriteAll(w, bytesOf32(count >>> 0)) === null) return null;
  for (const offset of offsets.all()) if (put(w, width, offset) === null) return null;
  if (!(((count + 1) * width) % 2 === 0)) {
    if (vecU8WriteAll(w, INIT_TABLE) === null) return null;
  }
  return vecU8WriteAll(w, blob.bytes());
}

/**
 * Insertion-ordered list of requested modules. Dedup key is
 * `(specifier, ScriptFetchParameters::Type, phase)` per JSC's
 * `ModuleAnalyzer::appendRequestedModule` (WebKit 90b2ecf79ae3).
 */
class RequestedModules implements Value {
  constructor(
    readonly keys: Inline<Pinned<Vec<StringID>>>,
    readonly values: Inline<Pinned<Vec<FetchParameters>>>,
    readonly phases: Inline<Pinned<Vec<ModulePhase>>>,
    readonly index: Inline<Pinned<HashMap<[StringID, u8, ModulePhase], usize, AutoHashContext, typeof OfAutoHashContext14>>>,
  ) {}

  static default(): RequestedModules {
    "use inline";
    return new RequestedModules(
      /* keys */ new Vec<u32>(),
      /* values */ new Vec<u32>(),
      /* phases */ new Vec<ModulePhase>(),
      /* index */ HashMap.default2(OfAutoHashContext14),
    );
  }

  getKeys(this: Pinned<RequestedModules>): Lasting<StringID[]> {
    return this.keys.all();
  }

  getValues(this: Pinned<RequestedModules>): Lasting<FetchParameters[]> {
    return this.values.all();
  }

  getPhases(this: Pinned<RequestedModules>): Lasting<ModulePhase[]> {
    return this.phases.all();
  }

  /** Returns `true` if `(key, type-of-value, phase)` was already present. */
  insertIfAbsent(this: Pinned<RequestedModules>, key: StringID, value: FetchParameters, phase: ModulePhase): boolean {
    const typeKey = fetchParametersToScriptFetchParametersType(value);
    if (this.index.containsKeyUsize([key, typeKey, phase])) return true;
    this.index.insert_4([key, typeKey, phase], this.keys.length);
    this.keys.push(key);
    this.values.push(value);
    this.phases.push(phase);
    return false;
  }
}

export class ModuleInfo implements Value {
  constructor(
    /** all strings in wtf-8. index in hashmap = StringID */
    readonly stringsMap: Inline<Pinned<HashMap<Pinned<Buf>, u32, AutoHashContext, typeof OfAutoHashContext27>>>,
    readonly stringsBuf: Inline<Pinned<Buf>>,
    readonly stringsLens: Inline<Pinned<Vec<u32>>>,
    readonly requestedModules: Inline<Pinned<RequestedModules>>,
    readonly buffer: Inline<Pinned<Vec<StringID>>>,
    readonly recordKinds: Inline<Pinned<Vec<RecordKind>>>,
    readonly flags: Inline<Pinned<Flags>>,
    readonly exportedNames: Inline<Pinned<HashMap<StringID, true, AutoHashContext, typeof OfAutoHashContext15>>>,
    public finalized: boolean,
  ) {}

  static create(isTypescript: boolean): Pinned<ModuleInfo> {
    return ModuleInfo.init(isTypescript);
  }

  static init(isTypescript: boolean): ModuleInfo {
    "use inline";
    return new ModuleInfo(
      /* stringsMap */ HashMap.default2(OfAutoHashContext27),
      new Buf(),
      /* stringsLens */ new Vec<u32>(),
      RequestedModules.default(),
      /* buffer */ new Vec<u32>(),
      new Vec<RecordKind>(),
      new Flags(false, isTypescript, false),
      /* exportedNames */ HashMap.default2(OfAutoHashContext15),
      /* finalized */ false,
    );
  }

  asDeserialized(this: Pinned<ModuleInfo>): ModuleInfoDeserialized {
    "use inline";
    return new ModuleInfoDeserialized(
      this.stringsBuf.bytes(),
      this.stringsLens.all(),
      this.requestedModules.getKeys(),
      this.requestedModules.getValues(),
      this.requestedModules.getPhases(),
      this.buffer.all(),
      this.recordKinds.all(),
      this.flags.copy(),
    );
  }

  addRecord(this: Pinned<ModuleInfo>, kind: RecordKind, data: Lasting<StringID[]>): void {
    "use inline";
    this.recordKinds.push(kind);
    this.buffer.add(data);
  }

  addImportInfoSingle(
    this: Pinned<ModuleInfo>,
    moduleName: StringID,
    importName: StringID,
    localName: StringID,
    fetchParameters: FetchParameters,
    onlyUsedAsType: boolean,
  ): void {
    "use inline";
    this.addRecord(onlyUsedAsType ? RecordKind.ImportInfoSingleTypeScript : RecordKind.ImportInfoSingle, [
      moduleName,
      importName,
      localName,
      fetchParameters,
    ]);
  }

  addImportInfoNamespace(this: Pinned<ModuleInfo>, moduleName: StringID, localName: StringID, fetchParameters: FetchParameters): void {
    this.addRecord(RecordKind.ImportInfoNamespace, [moduleName, STRING_ID_STAR_NAMESPACE, localName, fetchParameters]);
  }

  addImportInfoNamespaceDefer(this: Pinned<ModuleInfo>, moduleName: StringID, localName: StringID, fetchParameters: FetchParameters): void {
    this.addRecord(RecordKind.ImportInfoNamespaceDefer, [moduleName, STRING_ID_STAR_NAMESPACE, localName, fetchParameters]);
  }

  addExportInfoIndirect(
    this: Pinned<ModuleInfo>,
    exportName: StringID,
    importName: StringID,
    moduleName: StringID,
    fetchParameters: FetchParameters,
  ): void {
    "use inline";
    // a syntax error will be emitted later in this case
    if (this.hasOrAddExportedName(exportName)) return;
    this.addRecord(RecordKind.ExportInfoIndirect, [exportName, importName, moduleName, fetchParameters]);
  }

  addExportInfoLocal(this: Pinned<ModuleInfo>, exportName: StringID, localName: StringID): void {
    "use inline";
    // a syntax error will be emitted later in this case
    if (this.hasOrAddExportedName(exportName)) return;
    this.addRecord(RecordKind.ExportInfoLocal, [exportName, localName, 0xffffffff, FETCH_PARAMETERS_None]);
  }

  addExportInfoNamespace(this: Pinned<ModuleInfo>, exportName: StringID, moduleName: StringID, fetchParameters: FetchParameters): void {
    "use inline";
    // a syntax error will be emitted later in this case
    if (this.hasOrAddExportedName(exportName)) return;
    this.addRecord(RecordKind.ExportInfoNamespace, [exportName, moduleName, fetchParameters]);
  }

  addExportInfoStar(this: Pinned<ModuleInfo>, moduleName: StringID, fetchParameters: FetchParameters): void {
    this.addRecord(RecordKind.ExportInfoStar, [moduleName, fetchParameters]);
  }

  hasOrAddExportedName(this: Pinned<ModuleInfo>, name: StringID): boolean {
    return this.exportedNames.insertTrue(name, true, autoHashContextCtxEql_StringID) !== null;
  }

  /** The interned string table, `(buf, lens)`; usable before `finalize()`. */
  strings(this: Pinned<ModuleInfo>): [Bytes, Lasting<u32[]>] {
    return [this.stringsBuf.bytes(), this.stringsLens.all()];
  }

  /** Rewrites interned strings in place (`null` keeps one); ids, and so every record, stay valid. */
  rewriteStrings(this: Pinned<ModuleInfo>, replace: (a: Bytes) => Bytes | null): void {
    const buf = pinned(new Buf());
    const rewritten = pinned(new Vec<[u32, Bytes]>());
    let offset: usize = 0;
    const all = this.stringsLens.all();
    for (let index = 0; index < all.length; index++) {
      const start = offset;
      offset += all[index];
      const old = cut(this.stringsBuf.room, start, offset);
      const new_ = replace(old);
      if (new_ === null) {
        if (rewritten.length !== 0) buf.add(old);
        continue;
      }
      if (rewritten.length === 0) {
        buf.reserve(this.stringsBuf.length + new_.length);
        buf.add(cut(this.stringsBuf.room, 0, start));
      }
      this.stringsMap.removeBuf(old);
      rewritten.push([index >>> 0, new_]);
      buf.add(new_);
      all[index] = new_.length;
    }
    if (rewritten.length === 0) return;
    this.stringsBuf.become(buf);
    const bytess = rewritten.all();
    for (const [index, new_] of bytess) this.stringsMap.insertBuf(Buf.of(new_), index);
  }

  str(this: Pinned<ModuleInfo>, value: Bytes): StringID {
    const idx = this.stringsMap.getBuf(value);
    if (idx !== null) return idx;
    const idx2 = this.stringsLens.length;
    this.stringsBuf.add(value);
    this.stringsLens.push(value.length);
    // PERF: owned-key dupe; revisit with a raw-entry API.
    this.stringsMap.insertBuf(Buf.of(value), idx2);
    return idx2;
  }

  requestModule(this: Pinned<ModuleInfo>, importRecordPath: StringID, fetchParameters: FetchParameters): void {
    "use inline";
    // JSC dedupes by (specifier, ScriptFetchParameters::Type) per phase;
    // insert_if_absent mirrors that.
    this.requestedModules.insertIfAbsent(importRecordPath, fetchParameters, ModulePhase.Evaluation);
  }

  requestModuleWithPhase(this: Pinned<ModuleInfo>, importRecordPath: StringID, fetchParameters: FetchParameters, phase: ModulePhase): void {
    this.requestedModules.insertIfAbsent(importRecordPath, fetchParameters, phase);
  }

  /**
   * Appends `other`'s requested modules and import/export records to
   * `self`, re-interning its strings. The bundler prints the part ranges
   * of a chunk in parallel, each into its own `ModuleInfo`, then appends
   * them to the chunk's `ModuleInfo` in output order, so the chunk's
   * record lists its dependencies in the order JSC's parser would derive
   * from the printed source. `isTypescript` describes the destination
   * module and is left alone.
   */
  append(this: Pinned<ModuleInfo>, other: Pinned<ModuleInfo>): void {
    const ids = pinned(roomy<u32>(other.stringsLens.length));
    let offset: usize = 0;
    for (const len of other.stringsLens.all()) {
      ids.push(this.str(cut(other.stringsBuf.room, offset, offset + len)));
      offset += len;
    }
    // Record slots also hold `STAR_DEFAULT` / `STAR_NAMESPACE`, the
    // `ExportInfoLocal` padding word, and bitcast `FetchParameters`
    // (a string ID for host-defined loaders, otherwise a sentinel);
    // everything that is not an index into `other`'s string table is
    // copied through unchanged.
    const keys = other.requestedModules.getKeys();
    const values = other.requestedModules.getValues();
    const phases = other.requestedModules.getPhases();
    const count = Math.min(keys.length, values.length);
    const count2 = Math.min(count, phases.length);
    for (let i = 0; i < count2; i++) {
      const key = keys[i];
      const value = values[i];
      const phase = phases[i];
      this.requestedModules.insertIfAbsent(key < ids.length ? ids.room[key] : key, value < ids.length ? ids.room[value] : value, phase);
    }
    let i: usize = 0;
    for (const kind of other.recordKinds.all()) {
      const data = subarray(other.buffer.room, i, i + recordKindLen(kind));
      i += recordKindLen(kind);
      // Same first-declaration-wins rule as `add_export_info_*`.
      if (kind === RecordKind.ExportInfoIndirect || kind === RecordKind.ExportInfoLocal || kind === RecordKind.ExportInfoNamespace) {
        const raw = data[0];
        if (this.hasOrAddExportedName(raw < ids.length ? ids.room[raw] : raw)) continue;
      }
      this.recordKinds.push(kind);
      for (const item of data) this.buffer.push(item < ids.length ? ids.room[item] : item);
    }
    this.flags.containsImportMeta ||= other.flags.containsImportMeta;
    this.flags.hasTla ||= other.flags.hasTla;
  }

  /** find any exports marked as 'local' that are actually 'indirect' and fix them */
  finalize(this: Pinned<ModuleInfo>): true | null {
    const localNameToModuleName = pinned(
      HashMap.default2<StringID, LocalImport, AutoHashContext, typeof OfAutoHashContext15>(OfAutoHashContext15),
    );
    let i: usize = 0;
    const all = this.recordKinds.all();
    for (let idx = 0; idx < all.length; idx++) {
      const k = all[idx];
      if (k === RecordKind.ImportInfoSingle || k === RecordKind.ImportInfoSingleTypeScript) {
        localNameToModuleName.insert(
          this.buffer.room[i + 2],
          new LocalImport(
            /* moduleName */ this.buffer.room[i],
            /* importName */ this.buffer.room[i + 1],
            /* fetchParameters */ this.buffer.room[i + 3],
            idx,
            /* isNamespace */ false,
          ),
        );
      } else if ((k as RecordKind) === RecordKind.ImportInfoNamespace) {
        localNameToModuleName.insert(
          this.buffer.room[i + 2],
          new LocalImport(
            /* moduleName */ this.buffer.room[i],
            /* importName */ STRING_ID_STAR_NAMESPACE,
            /* fetchParameters */ this.buffer.room[i + 3],
            idx,
            /* isNamespace */ true,
          ),
        );
      }
      i += recordKindLen(k);
    }
    let i2: usize = 0;
    // Can't borrow self.record_kinds mutably while reading buffer; collect fixups.
    const tsFixups = pinned(new Vec<usize>());
    const recordKinds = this.recordKinds.all();
    for (let i3 = 0; i3 < recordKinds.length; i3++) {
      const klen = recordKindLen(recordKinds[i3]);
      if (recordKinds[i3] === RecordKind.ExportInfoLocal) {
        const ip = localNameToModuleName.get(this.buffer.room[i2 + 1], autoHashContextCtxHash_StringID, autoHashContextCtxEql_StringID);
        if (ip !== null) {
          // `import * as z from M; export { z }` is a Namespace export per
          // spec; encode it as indirect with import_name = STAR_NAMESPACE
          // so the record stays the same length and toJSModuleRecord
          // dispatches to addNamespaceExport.
          recordKinds[i3] = RecordKind.ExportInfoIndirect;
          this.buffer.room[i2 + 1] = ip.importName;
          this.buffer.room[i2 + 2] = ip.moduleName;
          this.buffer.room[i2 + 3] = ip.fetchParameters;
          // In TypeScript, the re-exported import may target a type-only
          // export that was elided. Convert the import to SingleTypeScript
          // so JSC tolerates it being NotFound during linking.
          if (!ip.isNamespace && this.flags.isTypescript) tsFixups.push(ip.recordKindsIdx);
        }
      }
      i2 += klen;
    }
    for (const idx of tsFixups.all()) this.recordKinds.room[idx] = RecordKind.ImportInfoSingleTypeScript;
    this.finalized = true;
    return true;
  }
}

class LocalImport implements Value {
  constructor(
    readonly moduleName: StringID,
    readonly importName: StringID,
    readonly fetchParameters: StringID,
    readonly recordKindsIdx: usize,
    readonly isNamespace: boolean,
  ) {}
}

/** For support JavaScriptCore */
const ASCII_ONLY_ALWAYS_ON_UNLESS_MINIFYING: boolean = true;

function canPrintWithoutEscape(c: i32, asciiOnly: boolean): boolean {
  "use inline";
  if (c <= LAST_ASCII) return c >= FIRST_ASCII && c !== 92 && c !== 34 && c !== 39 && c !== 96 && c !== 36;
  return !asciiOnly && c !== 65279 && c !== 8232 && c !== 8233 && (c < FIRST_HIGH_SURROGATE || c > LAST_LOW_SURROGATE);
}

const INDENTATION_SPACE_BUF: Bytes = repeated(ch(" "), 128);
const INDENTATION_TAB_BUF: Bytes = repeated(9, 128);

function bestQuoteCharForString<U extends SliceOf<number>>(str: U, allowBacktick: boolean): u8 {
  let singleCost: usize = 0;
  let doubleCost: usize = 0;
  let backtickCost: usize = 0;
  let i: usize = 0;
  const n = Math.min(str.length, 0x400);
  while (i < n) {
    // Loop invariant `i < n ≤ str.len()`; LLVM elides the bounds check.
    switch (str[i]) {
      case 39:
        singleCost++;
        break;
      case 34:
        doubleCost++;
        break;
      case 96:
        backtickCost++;
        break;
      case 10:
        singleCost++;
        doubleCost++;
        break;
      case 92:
        i++;
        break;
      case 36:
        if (i + 1 < str.length && str[i + 1] === 123) backtickCost++;
        break;
    }
    i++;
  }
  if (allowBacktick && backtickCost < Math.min(singleCost, doubleCost)) return ch("`");
  if (singleCost < doubleCost) return ch("'");
  return ch('"');
}

class Whitespacer implements Value {
  constructor(
    readonly normal: Bytes,
    readonly minify: Bytes,
  ) {}
}

function wsMinify_1(s: Bytes): Bytes {
  "use inline";
  const out = zeros(1);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify_10(s: Bytes): Bytes {
  "use inline";
  const out = zeros(10);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify_11(s: Bytes): Bytes {
  "use inline";
  const out = zeros(11);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify_13(s: Bytes): Bytes {
  "use inline";
  const out = zeros(13);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify_14(s: Bytes): Bytes {
  "use inline";
  const out = zeros(14);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify_15(s: Bytes): Bytes {
  "use inline";
  const out = zeros(15);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify_16(s: Bytes): Bytes {
  "use inline";
  const out = zeros(16);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify(s: Bytes): Bytes {
  "use inline";
  const out = zeros(17);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify_18(s: Bytes): Bytes {
  "use inline";
  const out = zeros(18);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify_19(s: Bytes): Bytes {
  "use inline";
  const out = zeros(19);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify_2(s: Bytes): Bytes {
  "use inline";
  const out = zeros(2);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify_20(s: Bytes): Bytes {
  "use inline";
  const out = zeros(20);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify_3(s: Bytes): Bytes {
  "use inline";
  const out = zeros(3);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify_4(s: Bytes): Bytes {
  "use inline";
  const out = zeros(4);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify_5(s: Bytes): Bytes {
  "use inline";
  const out = zeros(5);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

function wsMinify_7(s: Bytes): Bytes {
  "use inline";
  const out = zeros(7);
  let i: usize = 0;
  let j: usize = 0;
  while (i < s.length) {
    if (s[i] !== ch(" ")) {
      out[j] = s[i];
      j++;
    }
    i++;
  }
  return kept(out);
}

const NORMAL_WITH_TYPE_TSX: Bytes = bytesOf(' with { type: "tsx" }');

const NORMAL_WITH_TYPE_CSS: Bytes = bytesOf(' with { type: "css" }');

const NORMAL_WITH_TYPE_FILE: Bytes = bytesOf(' with { type: "file" }');

const NORMAL_WITH_TYPE_JSON: Bytes = bytesOf(' with { type: "json" }');

const NORMAL_WITH_TYPE_JSONC: Bytes = bytesOf(' with { type: "jsonc" }');

const NORMAL_WITH_TYPE_TOML: Bytes = bytesOf(' with { type: "toml" }');

const NORMAL_WITH_TYPE_YAML: Bytes = bytesOf(' with { type: "yaml" }');

const NORMAL_WITH_TYPE_JSON5: Bytes = bytesOf(' with { type: "json5" }');

const NORMAL_WITH_TYPE_XML: Bytes = bytesOf(' with { type: "xml" }');

const NORMAL_WITH_TYPE_WASM: Bytes = bytesOf(' with { type: "wasm" }');

const NORMAL_WITH_TYPE_NAPI: Bytes = bytesOf(' with { type: "napi" }');

const NORMAL_WITH_TYPE_BASE64: Bytes = bytesOf(' with { type: "base64" }');

const NORMAL_WITH_TYPE_DATAURL: Bytes = bytesOf(' with { type: "dataurl" }');

const NORMAL_WITH_TYPE_TEXT: Bytes = bytesOf(' with { type: "text" }');

const NORMAL_WITH_TYPE_SH: Bytes = bytesOf(' with { type: "sh" }');

const NORMAL_WITH_TYPE_SQLITE: Bytes = bytesOf(' with { type: "sqlite" }');

const NORMAL_WITH_TYPE_HTML: Bytes = bytesOf(' with { type: "html" }');

const NORMAL_WITH_TYPE_MD: Bytes = bytesOf(' with { type: "md" }');

const NORMAL_WITH_TYPE_C: Bytes = bytesOf(' with { type: "c" }');

const NORMAL_VAR_TEXT: Bytes = bytesOf("var {");

const NORMAL_AS_TEXT: Bytes = bytesOf("* as");

const NORMAL_FROM_TEXT: Bytes = bytesOf("from ");

const NORMAL_WITH_TYPE_JSX: Bytes = bytesOf(' with { type: "jsx" }');

const NORMAL_WITH_TYPE_JS: Bytes = bytesOf(' with { type: "js" }');

const NORMAL_WITH_TYPE_TS: Bytes = bytesOf(' with { type: "ts" }');

const PRINT_DECLS_NORMAL: Bytes = bytesOf(" = ");

const PRINT_DECLS_NORMAL_1: Bytes = bytesOf(" = ");

const PRINT_DISABLED_IMPORT_NORMAL: Bytes = bytesOf("(() => ({}))");

const PRINT_EXPR_NORMAL: Bytes = bytesOf(".main != ");

const PRINT_EXPR_NORMAL_1: Bytes = bytesOf(".main == ");

const PRINT_EXPR_NORMAL_2: Bytes = bytesOf(", ");

const PRINT_EXPR_NORMAL_3: Bytes = bytesOf(" => ");

const PRINT_FN_ARGS_NORMAL: Bytes = bytesOf(" = ");

const PRINT_INTERNAL_BUN_IMPORT_NORMAL: Bytes = bytesOf("var {");

const PRINT_INTERNAL_BUN_IMPORT_NORMAL_1: Bytes = bytesOf("} = ");

const PRINT_PURE_NORMAL: Bytes = bytesOf("/* @__PURE__ */ ");

const PRINT_REQUIRE_OR_IMPORT_EXPR_NORMAL: Bytes = bytesOf(", ");

const PRINT_STMT_NORMAL: Bytes = bytesOf("export * from ");

const PRINT_STMT_NORMAL_1: Bytes = bytesOf("from ");

const PRINT_STMT_NORMAL_2: Bytes = bytesOf("export {");

const PRINT_STMT_NORMAL_3: Bytes = bytesOf("} from ");

const MINIFY_10: Bytes = wsMinify_16(NORMAL_WITH_TYPE_TSX);

const MINIFY_11: Bytes = wsMinify_16(NORMAL_WITH_TYPE_CSS);

const MINIFY_12: Bytes = wsMinify(NORMAL_WITH_TYPE_FILE);

const MINIFY_13: Bytes = wsMinify(NORMAL_WITH_TYPE_JSON);

const MINIFY_14: Bytes = wsMinify_18(NORMAL_WITH_TYPE_JSONC);

const MINIFY_15: Bytes = wsMinify(NORMAL_WITH_TYPE_TOML);

const MINIFY_16: Bytes = wsMinify(NORMAL_WITH_TYPE_YAML);

const MINIFY_17: Bytes = wsMinify_18(NORMAL_WITH_TYPE_JSON5);

const MINIFY_18: Bytes = wsMinify_16(NORMAL_WITH_TYPE_XML);

const MINIFY_19: Bytes = wsMinify(NORMAL_WITH_TYPE_WASM);

const MINIFY_20: Bytes = wsMinify(NORMAL_WITH_TYPE_NAPI);

const MINIFY_21: Bytes = wsMinify_19(NORMAL_WITH_TYPE_BASE64);

const MINIFY_22: Bytes = wsMinify_20(NORMAL_WITH_TYPE_DATAURL);

const MINIFY_23: Bytes = wsMinify(NORMAL_WITH_TYPE_TEXT);

const MINIFY_24: Bytes = wsMinify_15(NORMAL_WITH_TYPE_SH);

const MINIFY_25: Bytes = wsMinify_19(NORMAL_WITH_TYPE_SQLITE);

const MINIFY_26: Bytes = wsMinify(NORMAL_WITH_TYPE_HTML);

const MINIFY_27: Bytes = wsMinify_15(NORMAL_WITH_TYPE_MD);

const MINIFY_28: Bytes = wsMinify_14(NORMAL_WITH_TYPE_C);

const MINIFY_4: Bytes = wsMinify_4(NORMAL_VAR_TEXT);

const MINIFY_5: Bytes = wsMinify_3(NORMAL_AS_TEXT);

const MINIFY_6: Bytes = wsMinify_4(NORMAL_FROM_TEXT);

const MINIFY_7: Bytes = wsMinify_16(NORMAL_WITH_TYPE_JSX);

const MINIFY_8: Bytes = wsMinify_15(NORMAL_WITH_TYPE_JS);

const MINIFY_9: Bytes = wsMinify_15(NORMAL_WITH_TYPE_TS);

const PRINT_DECLS_MINIFY: Bytes = wsMinify_1(PRINT_DECLS_NORMAL);

const PRINT_DECLS_MINIFY_1: Bytes = wsMinify_1(PRINT_DECLS_NORMAL_1);

const PRINT_DISABLED_IMPORT_MINIFY: Bytes = wsMinify_10(PRINT_DISABLED_IMPORT_NORMAL);

const PRINT_EXPR_MINIFY: Bytes = wsMinify_7(PRINT_EXPR_NORMAL);

const PRINT_EXPR_MINIFY_1: Bytes = wsMinify_7(PRINT_EXPR_NORMAL_1);

const PRINT_EXPR_MINIFY_2: Bytes = wsMinify_1(PRINT_EXPR_NORMAL_2);

const PRINT_EXPR_MINIFY_3: Bytes = wsMinify_2(PRINT_EXPR_NORMAL_3);

const PRINT_FN_ARGS_MINIFY: Bytes = wsMinify_1(PRINT_FN_ARGS_NORMAL);

const PRINT_INTERNAL_BUN_IMPORT_MINIFY: Bytes = wsMinify_4(PRINT_INTERNAL_BUN_IMPORT_NORMAL);

const PRINT_INTERNAL_BUN_IMPORT_MINIFY_1: Bytes = wsMinify_2(PRINT_INTERNAL_BUN_IMPORT_NORMAL_1);

const PRINT_PURE_MINIFY: Bytes = wsMinify_13(PRINT_PURE_NORMAL);

const PRINT_REQUIRE_OR_IMPORT_EXPR_MINIFY: Bytes = wsMinify_1(PRINT_REQUIRE_OR_IMPORT_EXPR_NORMAL);

const PRINT_STMT_MINIFY: Bytes = wsMinify_11(PRINT_STMT_NORMAL);

const PRINT_STMT_MINIFY_1: Bytes = wsMinify_4(PRINT_STMT_NORMAL_1);

const PRINT_STMT_MINIFY_2: Bytes = wsMinify_7(PRINT_STMT_NORMAL_2);

const PRINT_STMT_MINIFY_3: Bytes = wsMinify_5(PRINT_STMT_NORMAL_3);

/**
 * Thin const-generic facade kept for source-stable call sites (and external
 * callers in other crates that pass literal const args). It forwards to the
 * single non-generic-over-(quote/ascii/json) [`write_pre_quoted_string_inner`]
 * so the large escaping loop is monomorphized once per `(W, ENCODING)` instead
 * of once per `(W, QUOTE_CHAR, ASCII_ONLY, JSON, ENCODING)` — that fan-out was a
 * meaningful slice of this crate's `.text`. `#[inline]` so the wrapper itself
 * (a single tail call) costs nothing.
 */
export function writePreQuotedString<W>(
  textIn: Bytes,
  writer: W,
  writeAll: (discardingWriter: W, buf: Bytes) => void,
): true | ThrownJsPrinterErrorError {
  "use inline";
  return writePreQuotedStringInner(textIn, writer, 34, false, true, Encoding.Utf8, writeAll);
}

/**
 * `quote_char` / `ascii_only` / `json` are runtime args (were `const`): the
 * branches on them are cheap and well-predicted, and collapsing the
 * monomorphizations keeps the hot transpile pages dense (see the facade above).
 * `ENCODING` stays `const` — it changes the code-unit indexing structure of the
 * loop, so a per-encoding copy is genuinely different code.
 */
export function writePreQuotedStringInner<W, KIND extends Exact<Encoding>>(
  textIn: Bytes,
  writer: W,
  quoteChar: u8,
  asciiOnly: boolean,
  json: boolean,
  kind: KIND,
  writeAll: (discardingWriter: W, buf: Bytes) => void,
): true | ThrownJsPrinterErrorError {
  "use noinline";
  // this is a large hot-path function; logic is ported 1:1 but the
  // utf16 path needs &[u16] handling.
  let i: usize = 0;
  const n = kind === Encoding.Utf16 ? Math.trunc(textIn.length / 2) : textIn.length;
  while (i < n) {
    let width: u8;
    switch (kind) {
      case Encoding.Latin1:
      case Encoding.Ascii:
        width = 1;
        break;
      case Encoding.Utf8:
        width = wtf8ByteSequenceLengthWithInvalid(textIn[i]);
        break;
      default:
        width = 1;
        break;
    }
    const clampedWidth = Math.min(width, Math.max(n - i, 0));
    let c: i32;
    switch (kind) {
      case Encoding.Utf8: {
        let bytes: Bytes;
        switch (clampedWidth) {
          case 1:
            bytes = fourBytes(textIn[i], 0, 0, 0);
            break;
          case 2:
            bytes = fourBytes(textIn[i], textIn[i + 1], 0, 0);
            break;
          case 3:
            bytes = fourBytes(textIn[i], textIn[i + 1], textIn[i + 2], 0);
            break;
          case 4:
            bytes = fourBytes(textIn[i], textIn[i + 1], textIn[i + 2], textIn[i + 3]);
            break;
          default:
            unreachable();
        }
        c = decodeWtf8RuneT<i32, typeof OfI32>(bytes, width, 0, OfI32);
        break;
      }
      case Encoding.Ascii:
      case Encoding.Latin1:
        c = textIn[i];
        break;
      default:
        // TODO: if this is a part of a surrogate pair, we could parse the whole codepoint in order
        // to emit it as a single \u{result} rather than two paired \uLOW\uHIGH.
        // eg: "\u{10334}" will convert to "𐌴" without this.
        if (kind === Encoding.Utf16) {
          const lo = textIn[i * 2];
          const hi = textIn[i * 2 + 1];
          c = lo | (hi << 8);
        } else {
          c = textIn[i];
        }
        break;
    }
    if (canPrintWithoutEscape(c, asciiOnly)) {
      if (kind === Encoding.Ascii || kind === Encoding.Utf8) {
        const remain = cut(textIn, i + clampedWidth);
        const j = indexOfNeedsEscapeForJavaScriptString(remain, quoteChar);
        if (j !== null) {
          try {
            writeAll(writer, cut(textIn, i, i + clampedWidth + j));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
          i += clampedWidth + j;
        } else {
          try {
            writeAll(writer, cut(textIn, i));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
          break;
        }
      } else {
        const codepointBytes = zeros(4);
        const codepointLen = encodeWtf8Rune(codepointBytes, c >>> 0);
        try {
          writeAll(writer, cut(codepointBytes, 0, codepointLen));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownJsPrinterErrorError(errorFrom(e.error));
        }
        i += clampedWidth;
      }
      continue;
    }
    switch (c) {
      case 7:
        try {
          writeAll(writer, json ? letters("\\u0007") : letters("\\x07"));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownJsPrinterErrorError(errorFrom(e.error));
        }
        i++;
        break;
      case 8:
        try {
          writeAll(writer, letters("\\b"));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownJsPrinterErrorError(errorFrom(e.error));
        }
        i++;
        break;
      case 12:
        try {
          writeAll(writer, letters("\\f"));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownJsPrinterErrorError(errorFrom(e.error));
        }
        i++;
        break;
      case 10:
        if (quoteChar === ch("`")) {
          try {
            writeAll(writer, letters("\n"));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
        } else {
          try {
            writeAll(writer, letters("\\n"));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
        }
        i++;
        break;
      case 13:
        try {
          writeAll(writer, letters("\\r"));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownJsPrinterErrorError(errorFrom(e.error));
        }
        i++;
        break;
      case 11:
        // \v
        try {
          writeAll(writer, json ? letters("\\u000B") : letters("\\v"));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownJsPrinterErrorError(errorFrom(e.error));
        }
        i++;
        break;
      case 92:
        // "\\"
        try {
          writeAll(writer, letters("\\\\"));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownJsPrinterErrorError(errorFrom(e.error));
        }
        i++;
        break;
      case 34:
        if (quoteChar === ch('"')) {
          try {
            writeAll(writer, letters('\\"'));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
        } else {
          try {
            writeAll(writer, letters('"'));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
        }
        i++;
        break;
      case 39:
        if (quoteChar === ch("'")) {
          try {
            writeAll(writer, letters("\\'"));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
        } else {
          try {
            writeAll(writer, letters("'"));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
        }
        i++;
        break;
      case 96:
        if (quoteChar === ch("`")) {
          try {
            writeAll(writer, letters("\\`"));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
        } else {
          try {
            writeAll(writer, letters("`"));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
        }
        i++;
        break;
      case 36:
        if (quoteChar === ch("`")) {
          let next: i32 | null;
          if (i + clampedWidth < n) {
            if (kind === Encoding.Utf16) {
              const lo = textIn[(i + clampedWidth) * 2];
              const hi = textIn[(i + clampedWidth) * 2 + 1];
              next = lo | (hi << 8);
            } else {
              next = textIn[i + clampedWidth];
            }
          } else {
            next = null;
          }
          if (next === 123) {
            try {
              writeAll(writer, letters("\\$"));
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              return new ThrownJsPrinterErrorError(errorFrom(e.error));
            }
          } else {
            try {
              writeAll(writer, letters("$"));
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              return new ThrownJsPrinterErrorError(errorFrom(e.error));
            }
          }
        } else {
          try {
            writeAll(writer, letters("$"));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
        }
        i++;
        break;
      case 9:
        if (quoteChar === ch("`")) {
          try {
            writeAll(writer, letters("\t"));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
        } else {
          try {
            writeAll(writer, letters("\\t"));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
        }
        i++;
        break;
      default:
        i += width;
        if (c <= 255 && !json) {
          const h = hex2Upper(c & 255);
          try {
            writeAll(writer, fourBytes(ch("\\"), ch("x"), h[0], h[1]));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
        } else if (c <= 0xffff) {
          try {
            writeAll(writer, bmpEscape(c >>> 0));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
        } else {
          try {
            writeAll(writer, surrogatePairEscape(c >>> 0));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownJsPrinterErrorError(errorFrom(e.error));
          }
        }
    }
  }
  return true;
}

export function quoteForJson(text: Bytes, bytes: Pinned<MutableString>, asciiOnly: boolean): true | ThrownJsPrinterErrorError {
  // `ascii_only` is threaded at runtime so
  // the heavy escaper isn't monomorphized per ascii_only/quote-char combo.
  //
  // Heuristic reservation (~12.5% slack) instead of `estimate_length_for_utf8`,
  // which would do a full SIMD scan + per-escape rune decode over `text` just
  // to size the buffer — the same work `write_pre_quoted_string_inner` repeats
  // immediately below. Tab-indented JS (e.g. three.js) has ~9.4% of bytes
  // needing 2-byte escapes (tabs + newlines + quotes/backslashes), so 6.25%
  // slack would under-shoot and force a 2x doubling memcpy of the whole
  // source. The writer still grows on demand if this under-shoots.
  bytes.growIfNeeded(text.length + int(u64(text.length) >> 3n) + 8);
  bytes.appendChar(ch('"'));
  const result = writePreQuotedStringInner(text, bytes, ch('"'), asciiOnly, true, Encoding.Utf8, ownWriteAllBytes);
  if (result instanceof ThrownJsPrinterErrorError) return result;
  bytes.appendChar(ch('"'));
  return true;
}

export function writeJsonString(input: Bytes, writer: Pinned<Buf>): true | ThrownJsPrinterErrorError {
  try {
    vecWriteAll(writer, letters('"'));
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownJsPrinterErrorError(errorFrom(e.error));
  }
  const result = writePreQuotedStringInner(input, writer, ch('"'), false, true, Encoding.Utf8, vecWriteAll);
  if (result instanceof ThrownJsPrinterErrorError) return result;
  try {
    vecWriteAll(writer, letters('"'));
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownJsPrinterErrorError(errorFrom(e.error));
  }
  return true;
}

export class Options implements Value {
  constructor(
    public bundling: boolean,
    readonly toCommonjsRef: AstRef,
    readonly toEsmRef: AstRef,
    /** `__preload`: when set, an `import()` of a chunk is printed as `(__preload(chunkId), import(path))`. */
    readonly modulePreloadRef: AstRef,
    readonly requireRef: AstRef | null,
    readonly importMetaRef: AstRef,
    readonly hmrRef: AstRef,
    public indent: Indentation,
    readonly sourceMapHandler: OnSourceMapChunk | null,
    /** `print_ast` hands `source_map_handler` an `InternalSourceMap` whatever the platform. */
    readonly internalSourceMap: boolean,
    readonly target: Target,
    public moduleInfo: Pinned<ModuleInfo> | null,
    readonly inputFilesForDevServer: Lasting<Pinned<Source>[]> | null,
    /**
     * Borrowed from `BundledAst.commonjs_named_exports`; the printer only
     * reads from it.
     */
    readonly commonjsNamedExports: Pinned<StringArrayHashMap<Pinned<CommonJSNamedExport>>> | null,
    readonly commonjsNamedExportsDeoptimized: boolean,
    readonly commonjsModuleExportsAssignedDeoptimized: boolean,
    readonly commonjsNamedExportsRef: AstRef,
    readonly commonjsModuleRef: AstRef,
    readonly minifyWhitespace: boolean,
    readonly minifyIdentifiers: boolean,
    readonly minifySyntax: boolean,
    readonly printDceAnnotations: boolean,
    /** Marks the braces of object literals in the source map, see `mark_object_brace`. */
    readonly codeCoverage: boolean,
    readonly inlineRequireAndImportErrors: boolean,
    /**
     * A bundler renamer named every symbol. Those renamers reserve `NaN`,
     * `Infinity` and `undefined`, so the printer may emit those globals as
     * bare identifiers without a user binding shadowing them.
     */
    readonly hasRunSymbolRenamer: boolean,
    readonly requireOrImportMetaSource: RequireOrImportMetaSource | null,
    /** Module type of the file being printed. `Esm` prints `__toESM(.., 1)`, which ignores `__esModule`. */
    readonly inputModuleType: ModuleType,
    readonly moduleType: BundleEnumsFormat,
    /**
     * Borrowed from `LinkerGraph.ts_enums` (one shared map for the whole
     * bundle); the printer only reads from it.
     */
    readonly tsEnums: Pinned<
      ArrayHashMap<AstRef, Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>>
    > | null,
    /**
     * Borrowed from `LinkerGraph.import_member_bindings`: `X.name` property
     * reads the linker bound straight to an export (see `E::Dot::is_import_property_use`).
     */
    readonly importMemberBindings: Pinned<ArrayHashMap<AstRef, Pinned<StringHashMap<AstRef, Vec<AstRef>, typeof OfBytes3>>>> | null,
    /**
     * Some `import()` / `require()` in this file reads through import items,
     * so a pattern may bind one (see `Symbol::is_bound_import_item`).
     */
    readonly hasDynamicImportItems: boolean,
    public hasDeferredRequires: boolean,
    /**
     * Borrowed from `LinkerGraph.files[i].line_offset_table`. The same
     * source can print into multiple part-ranges/chunks, so the table must
     * not be consumed. `get_source_map_builder` moves the borrow into the
     * builder as `LineOffsetTables::Borrowed`.
     */
    public lineOffsetTables: Pinned<MultiArrayList<LineOffsetTable>> | null,
    readonly mangledProps: Pinned<ArrayHashMap<AstRef, Bytes>> | null,
  ) {}

  moved(): Options {
    return new Options(
      this.bundling,
      this.toCommonjsRef,
      this.toEsmRef,
      this.modulePreloadRef,
      this.requireRef,
      this.importMetaRef,
      this.hmrRef,
      this.indent,
      this.sourceMapHandler,
      this.internalSourceMap,
      this.target,
      this.moduleInfo,
      this.inputFilesForDevServer,
      this.commonjsNamedExports,
      this.commonjsNamedExportsDeoptimized,
      this.commonjsModuleExportsAssignedDeoptimized,
      this.commonjsNamedExportsRef,
      this.commonjsModuleRef,
      this.minifyWhitespace,
      this.minifyIdentifiers,
      this.minifySyntax,
      this.printDceAnnotations,
      this.codeCoverage,
      this.inlineRequireAndImportErrors,
      this.hasRunSymbolRenamer,
      this.requireOrImportMetaSource,
      this.inputModuleType,
      this.moduleType,
      this.tsEnums,
      this.importMemberBindings,
      this.hasDynamicImportItems,
      this.hasDeferredRequires,
      this.lineOffsetTables,
      this.mangledProps,
    );
  }

  requireOrImportMetaForSource(this: Pinned<Options>, id: u32, wasUnwrappedRequire: boolean): RequireOrImportMeta {
    "use inline";
    const source = this.requireOrImportMetaSource;
    if (source !== null) return source.requireOrImportMetaForSource(id, wasUnwrappedRequire);
    return RequireOrImportMeta.default();
  }
}

/**
 * Downstream-compat: `print_json` callers pass this. Only the fields any caller actually sets are surfaced
 * here and forwarded into `Options { .. }` inside `print_json`.
 */
export class PrintJsonOptions implements Value {
  constructor(
    readonly indent: Indentation,
    readonly mangledProps: Pinned<ArrayHashMap<AstRef, Bytes>> | null,
    readonly minifyWhitespace: boolean,
  ) {}

  static default(): PrintJsonOptions {
    return new PrintJsonOptions(Indentation.default(), null, false);
  }
}

export class RequireOrImportMeta implements Value {
  constructor(
    readonly wrapperRef: AstRef,
    readonly exportsRef: AstRef,
    readonly isWrapperAsync: boolean,
    readonly wasUnwrappedRequire: boolean,
  ) {}

  withExportsRef(value: AstRef): RequireOrImportMeta {
    "use inline";
    return new RequireOrImportMeta(this.wrapperRef, /* exportsRef */ value, this.isWrapperAsync, this.wasUnwrappedRequire);
  }

  static default(): RequireOrImportMeta {
    return new RequireOrImportMeta(
      /* wrapperRef */ refDefault(),
      /* exportsRef */ refDefault(),
      /* isWrapperAsync */ false,
      /* wasUnwrappedRequire */ false,
    );
  }
}

function isIdentifierOrNumericConstantOrPropertyAccess(expr: Expr): boolean {
  const data = expr.data;
  switch (data.kind) {
    case AstExprDataKind.EIdentifier:
    case AstExprDataKind.EDot:
    case AstExprDataKind.EIndex:
      // Visit-pass rewrites that print as an identifier or property access.
      return true;
    case AstExprDataKind.EImportIdentifier:
    case AstExprDataKind.ECommonjsExportIdentifier:
    case AstExprDataKind.ESpecial:
    case AstExprDataKind.ERequireCallTarget:
    case AstExprDataKind.ERequireResolveCallTarget:
    case AstExprDataKind.ERequireMain:
    case AstExprDataKind.EImportMeta:
    case AstExprDataKind.EImportMetaMain:
    case AstExprDataKind.EUndefined:
      return true;
    case AstExprDataKind.EInlinedEnum:
      return isIdentifierOrNumericConstantOrPropertyAccess(storeRefAsPtr<Pinned<InlinedEnum>>(data.value)!.value);
    case AstExprDataKind.ENumber: {
      const e = data.value;
      return numberIsInfinite(+e) || !rawEquals(e, e);
    }
    default:
      return false;
  }
}

export const enum PrintResultKind {
  Result,
  Err,
}
export type PrintResult =
  | { readonly kind: PrintResultKind.Result; readonly value: PrintResultSuccess }
  | { readonly kind: PrintResultKind.Err; readonly value: JsPrinterErrorError };

export class PrintResultSuccess implements Value {
  constructor(
    readonly code: Bytes,
    readonly sourceMap: Pinned<Chunk> | null,
  ) {}

  withCode(value: Bytes): PrintResultSuccess {
    "use inline";
    return new PrintResultSuccess(value, this.sourceMap);
  }
}

const enum ExprFlag {
  ForbidCall,
  ForbidIn,
  HasNonOptionalChainParent,
  ExprResultIsUnused,
  IsFollowedByOf,
}

function exprFlagNone(): u8 {
  return 0;
}

function exprFlagForbidCall(): u8 {
  return (1 << ExprFlag.ForbidCall) & 255;
}

function exprFlagHasNonOptionalChainParent(): u8 {
  return (1 << ExprFlag.HasNonOptionalChainParent) & 255;
}

function exprFlagExprResultIsUnused(): u8 {
  return (1 << ExprFlag.ExprResultIsUnused) & 255;
}

function exprFlagIsFollowedByOf(): u8 {
  return (1 << ExprFlag.IsFollowedByOf) & 255;
}

const enum ClauseItemAs {
  Import,
  Var,
  Export,
  ExportFrom,
}

/**
 * Re-borrow an arena-owned `StoreSlice<T>` for the print pass. Kept as a
 * free fn (vs. calling `.slice()` inline); the printer only ever reads these.
 */
function sliceOf<T_>(p: Lasting<T_[]>): Lasting<T_[]> {
  return p;
}

/** `EnumSet<T>` field-style mutation helper. */
function setFlag(set: u8, flag: AstProperty, on: boolean): u8 {
  "use inline";
  if (on) {
    set = (set | (1 << flag)) & 255;
    return set;
  }
  set = set & ~(1 << flag) & 255;
  return set;
}

/** `fn NewPrinter(...) type` → generic struct. */
class Printer<
  ASCII_ONLY extends Exact<boolean>,
  IS_JSON extends Exact<boolean>,
  GENERATE_SOURCE_MAP extends Exact<boolean>,
> implements Value {
  constructor(
    readonly importRecords: Lasting<Pinned<ImportRecord>[]>,
    public needsSemicolon: boolean,
    public stmtStart: i32,
    readonly options: Inline<Pinned<Options>>,
    public exportDefaultStart: i32,
    public arrowExprStart: i32,
    public forOfInitStart: i32,
    public prevOp: Code,
    public prevOpEnd: i32,
    public prevNumEnd: i32,
    public prevRegExpEnd: i32,
    public writer: Pinned<Writer>,
    readonly renamer: Renamer,
    public prevStmtTag: AstStmtTag,
    readonly sourceMapBuilder: Inline<Pinned<NewBuilder>>,
    readonly temporaryBindings: Inline<Pinned<Vec<Pinned<AstBProperty>>>>,
    readonly binaryExpressionStack: Inline<Pinned<Records<BinaryExpressionVisitor>>>,
    readonly stackCheck: StackCheck,
    public stackOverflowed: boolean,
    public wasLazyExport: boolean,
    public moduleInfo: Pinned<ModuleInfo> | null,
    readonly asciiOnly: ASCII_ONLY,
    readonly generateSourceMap: GENERATE_SOURCE_MAP,
    readonly isJson2: IS_JSON,
  ) {}

  /**
   * When Printer is used as a io.Writer, this represents it's error type, aka nothing.
   * Reborrow the optional `ModuleInfo` for the duration of `&mut self`.
   * Callers that need to interleave other calls on `self` (e.g.
   * `name_for_symbol`) must fetch those values *before* calling this, then
   * re-call `module_info()` — see PORTING.md §Forbidden re: lifetime-extend.
   */
  getModuleInfo(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): Pinned<ModuleInfo> | null {
    "use inline";
    if (!this.asciiOnly) return null;
    return this.moduleInfo;
  }

  binaryCheckAndPrepare(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, v: Pinned<BinaryExpressionVisitor>): boolean {
    const e = v.e;
    const entry = tableGetPtrConst(TABLE, storeRefAsPtr<Pinned<Binary>>(e)!.op);
    const eLevel = entry.level;
    v.entry = entry;
    v.wrap =
      levelGte(v.level, eLevel) || (storeRefAsPtr<Pinned<Binary>>(e)!.op === Code.BinIn && (v.flags & (1 << ExprFlag.ForbidIn)) !== 0);
    // Destructuring assignments must be parenthesized
    const n = this.writer.written();
    if (n === this.stmtStart || n === this.arrowExprStart) {
      if (storeRefAsPtr<Pinned<Binary>>(e)!.left.data.kind === AstExprDataKind.EObject) v.wrap = true;
    }
    if (v.wrap) {
      this.print(letters("("));
      v.flags = (v.flags | (1 << ExprFlag.ForbidIn)) & 255;
    }
    v.leftLevel = levelSub(eLevel, 1);
    v.rightLevel = levelSub(eLevel, 1);
    if (codeIsRightAssociative(storeRefAsPtr<Pinned<Binary>>(e)!.op)) v.leftLevel = eLevel;
    if (codeIsLeftAssociative(storeRefAsPtr<Pinned<Binary>>(e)!.op)) v.rightLevel = eLevel;
    const op = storeRefAsPtr<Pinned<Binary>>(e)!.op;
    if (op === Code.BinNullishCoalescing) {
      // "??" can't directly contain "||" or "&&" without being wrapped in parentheses
      const data = storeRefAsPtr<Pinned<Binary>>(e)!.left.data;
      if (data.kind === AstExprDataKind.EBinary) {
        const op = storeRefAsPtr<Pinned<Binary>>(data.value)!.op;
        if (op === Code.BinLogicalAnd || op === Code.BinLogicalOr) v.leftLevel = Level.Prefix as Level;
      }
      const data2 = storeRefAsPtr<Pinned<Binary>>(e)!.right.data;
      if (data2.kind === AstExprDataKind.EBinary) {
        const right = data2.value;
        const op = storeRefAsPtr<Pinned<Binary>>(right)!.op;
        if (op === Code.BinLogicalAnd || op === Code.BinLogicalOr) v.rightLevel = Level.Prefix as Level;
      }
    } else if (op === Code.BinPow) {
      // "**" can't contain certain unary expressions
      const data = storeRefAsPtr<Pinned<Binary>>(e)!.left.data;
      switch (data.kind) {
        case AstExprDataKind.EUnary:
          if (codeUnaryAssignTarget(storeRefAsPtr<Pinned<Unary>>(data.value)!.op) === AssignTarget.None) v.leftLevel = Level.Call as Level;
          break;
        case AstExprDataKind.EAwait:
        case AstExprDataKind.EUndefined:
        case AstExprDataKind.ENumber:
          v.leftLevel = Level.Call;
          break;
        case AstExprDataKind.EBoolean:
        case AstExprDataKind.EBranchBoolean:
          // When minifying, booleans are printed as "!0 and "!1"
          if (this.options.minifySyntax) v.leftLevel = Level.Call as Level;
          break;
      }
    }
    // Special-case "#foo in bar"
    const data = storeRefAsPtr<Pinned<Binary>>(e)!.left.data;
    if (data.kind === AstExprDataKind.EPrivateIdentifier) {
      const private_ = data.value;
      if (storeRefAsPtr<Pinned<Binary>>(e)!.op === Code.BinIn) {
        const name = this.nameForSymbol(private_);
        this.addSourceMappingForName(storeRefAsPtr<Pinned<Binary>>(e)!.left.loc, name, private_);
        this.printIdentifier(name);
        this.binaryVisitRightAndFinish(v);
        return false;
      }
    }
    v.leftFlags = 0;
    if ((v.flags & (1 << ExprFlag.ForbidIn)) !== 0) v.leftFlags = (v.leftFlags | (1 << ExprFlag.ForbidIn)) & 255;
    if (storeRefAsPtr<Pinned<Binary>>(e)!.op === Code.BinComma) v.leftFlags = (v.leftFlags | (1 << ExprFlag.ExprResultIsUnused)) & 255;
    return true;
  }

  binaryVisitRightAndFinish(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, v: Pinned<BinaryExpressionVisitor>): void {
    const { e, entry } = v;
    let flags: u8 = 0;
    if (storeRefAsPtr<Pinned<Binary>>(e)!.op !== Code.BinComma) this.printSpace();
    if (entry.isKeyword) {
      this.printSpaceBeforeIdentifier();
      this.print(entry.text);
    } else {
      this.printSpaceBeforeOperator(storeRefAsPtr<Pinned<Binary>>(e)!.op);
      this.print(entry.text);
      this.prevOp = storeRefAsPtr<Pinned<Binary>>(e)!.op;
      this.prevOpEnd = this.writer.written();
    }
    this.printSpace();
    // The result of the right operand of the comma operator is unused if the caller doesn't use it
    if (storeRefAsPtr<Pinned<Binary>>(e)!.op === Code.BinComma && (v.flags & (1 << ExprFlag.ExprResultIsUnused)) !== 0)
      flags = (flags | (1 << ExprFlag.ExprResultIsUnused)) & 255;
    if ((v.flags & (1 << ExprFlag.ForbidIn)) !== 0) flags = (flags | (1 << ExprFlag.ForbidIn)) & 255;
    this.printExpr(storeRefAsPtr<Pinned<Binary>>(e)!.right, v.rightLevel, flags);
    if (v.wrap) {
      this.print(letters(")"));
    }
  }

  fmt(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, args: string): true | ThrownJsPrinterErrorError {
    // Rust can't pre-count `fmt::Arguments` without formatting,
    // so stream each formatted chunk straight into the writer's
    // buffer instead — same zero-heap property without
    // formatting twice.
    const adapter: Gc<Ref<Pinned<FmtAdapter>>> = new Ref<Pinned<FmtAdapter>>(new FmtAdapter(this.writer));
    const writeStr: true | null = new FmtAdapterAsWrite_2(adapter.value).writeStr(args);
    if (writeStr === null) {
      return new ThrownJsPrinterErrorError({ kind: ErrorKind.WriteFailed });
    }
    return true;
  }

  /** Polymorphic print: bytes or single char. */
  print<U extends PrintArg>(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, str: U): void {
    printArgPrintInto(str, this.writer);
  }

  unindent(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    "use inline";
    this.options.indent = this.options.indent.withCount(Math.max(this.options.indent.count - 1, 0));
  }

  indent(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    "use inline";
    this.options.indent = this.options.indent.withCount(this.options.indent.count + 1);
  }

  printIndent(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    if (this.options.indent.count === 0 || this.options.minifyWhitespace) return;
    const indentationBuf = this.options.indent.character === IndentationCharacter.Space ? INDENTATION_SPACE_BUF : INDENTATION_TAB_BUF;
    let i: usize = this.options.indent.count * this.options.indent.scalar;
    while (i > 0) {
      const amt = Math.min(i, 128);
      this.print(cut(indentationBuf, 0, amt));
      i -= amt;
    }
  }

  mangledPropName(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, ref_: AstRef): Bytes {
    const ref2 = this.renamer.symbols.follow(ref_);
    // TODO: we don't support that
    const mangledProps = this.options.mangledProps;
    if (mangledProps !== null) {
      const name = mangledProps.get(ref2, refHash, refEq);
      if (name !== null) return name;
    }
    return this.nameForSymbol(ref2);
  }

  printSpace(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    "use inline";
    if (!this.options.minifyWhitespace) {
      this.print(letters(" "));
    }
  }

  printNewline(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    "use inline";
    if (!this.options.minifyWhitespace) {
      this.print(letters("\n"));
    }
  }

  printSemicolonAfterStatement(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    "use inline";
    if (!this.options.minifyWhitespace) {
      this.print(letters(";\n"));
      return;
    }
    this.needsSemicolon = true;
  }

  printSemicolonIfNeeded(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    "use inline";
    if (this.needsSemicolon) {
      this.print(letters(";"));
      this.needsSemicolon = false;
    }
  }

  printEquals(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    if (this.options.minifyWhitespace) {
      this.print(letters("="));
      return;
    }
    this.print(letters(" = "));
  }

  printGlobalBunImportStatement(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, import_: Pinned<AstSImport>): void {
    "use inline";
    if (!this.asciiOnly) unreachable();
    this.printInternalBunImport(import_, letters("globalThis.Bun"));
  }

  printInternalBunImport(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    import_: Pinned<AstSImport>,
    statement: Bytes | null,
  ): void {
    if (!this.asciiOnly) unreachable();
    if (!locIsEmpty(import_.starNameLoc)) {
      this.print(letters("var "));
      this.printSymbol(import_.namespaceRef);
      this.printSpace();
      this.print(letters("="));
      this.printSpaceBeforeIdentifier();
      if (statement === null) {
        this.printRequireOrImportExpr(import_.importRecordIndex, false, [], EXPR_EMPTY, Level.Lowest, exprFlagNone());
      } else {
        this.print(statement);
      }
      this.printSemicolonAfterStatement();
      this.printIndent();
    }
    const default_ = import_.defaultName;
    if (default_ !== null) {
      this.printSemicolonIfNeeded();
      this.print(letters("var "));
      this.printSymbol(default_.ref_);
      if (statement === null) {
        this.printEquals();
        this.printRequireOrImportExpr(import_.importRecordIndex, false, [], EXPR_EMPTY, Level.Lowest, exprFlagNone());
      } else {
        this.printEquals();
        this.print(statement);
      }
      this.printSemicolonAfterStatement();
    }
    if (sliceOf(import_.items).length > 0) {
      this.printSemicolonIfNeeded();
      this.printWhitespacer(new Whitespacer(PRINT_INTERNAL_BUN_IMPORT_NORMAL, PRINT_INTERNAL_BUN_IMPORT_MINIFY));
      if (!import_.isSingleLine) {
        this.printNewline();
        this.indent();
        this.printIndent();
      }
      const all = sliceOf(import_.items);
      for (let i = 0; i < all.length; i++) {
        const item = all[i];
        if (i > 0) {
          this.print(letters(","));
          this.printSpace();
          if (!import_.isSingleLine) {
            this.printNewline();
            this.printIndent();
          }
        }
        this.printClauseItemAs(item, ClauseItemAs.Var);
      }
      if (!import_.isSingleLine) {
        this.printNewline();
        this.unindent();
      } else {
        this.printSpace();
      }
      this.printWhitespacer(new Whitespacer(PRINT_INTERNAL_BUN_IMPORT_NORMAL_1, PRINT_INTERNAL_BUN_IMPORT_MINIFY_1));
      if (locIsEmpty(import_.starNameLoc) && import_.defaultName === null) {
        if (statement === null) {
          this.printRequireOrImportExpr(import_.importRecordIndex, false, [], EXPR_EMPTY, Level.Lowest, exprFlagNone());
        } else {
          this.print(statement);
        }
      } else {
        const name = import_.defaultName;
        if (name !== null) {
          this.printSymbol(name.ref_);
        } else {
          this.printSymbol(import_.namespaceRef);
        }
      }
      this.printSemicolonAfterStatement();
    }
  }

  printSpaceBeforeIdentifier(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    if (
      this.writer.written() > 0 &&
      (isIdentifierContinue(this.writer.writerTraitPrevChar()) || this.writer.written() === this.prevRegExpEnd)
    ) {
      this.print(letters(" "));
    }
  }

  maybePrintSpace(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    const writerTraitPrevChar = this.writer.writerTraitPrevChar();
    if (writerTraitPrevChar === 0 || writerTraitPrevChar === ch(" ") || writerTraitPrevChar === 10) return;
    this.print(letters(" "));
  }

  printDotThenPrefix(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): Level {
    "use inline";
    this.print(letters(".then(() => "));
    return Level.Comma;
  }

  printUndefined(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, loc: Loc, level: Level): void {
    if (this.options.minifySyntax) {
      if (levelGte(level, Level.Prefix)) {
        this.addSourceMapping(loc);
        this.print(letters("(void 0)"));
        return;
      }
      this.printSpaceBeforeIdentifier();
      this.addSourceMapping(loc);
      this.print(letters("void 0"));
      return;
    }
    this.printSpaceBeforeIdentifier();
    this.addSourceMapping(loc);
    this.print(letters("undefined"));
  }

  printBody(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, stmt: Stmt): void {
    const data = stmt.data;
    if (data.kind === AstStmtDataKind.SBlock) {
      const block = data.value;
      this.printSpace();
      this.printBlock(stmt.loc, sliceOf(storeRefAsPtr<Pinned<Block>>(block)!.stmts), storeRefAsPtr<Pinned<Block>>(block)!.closeBraceLoc);
      this.printNewline();
      return;
    }
    this.printNewline();
    this.indent();
    if (this.printStmt(stmt) instanceof ThrownJsPrinterErrorError) {
      unreachable();
    }
    this.unindent();
  }

  printBlockBody(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, stmts: Lasting<Stmt[]>): void {
    for (const stmt of stmts) {
      this.printSemicolonIfNeeded();
      if (this.printStmt(stmt) instanceof ThrownJsPrinterErrorError) {
        unreachable();
      }
    }
  }

  printBlock(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    loc: Loc,
    stmts: Lasting<Stmt[]>,
    closeBraceLoc: Loc | null,
  ): void {
    this.addSourceMapping(loc);
    this.print(letters("{"));
    if (stmts.length !== 0) {
      this.printNewline();
      this.indent();
      this.printBlockBody(stmts);
      this.unindent();
      this.printIndent();
    }
    if (closeBraceLoc !== null) {
      if (closeBraceLoc > loc) this.addSourceMapping(closeBraceLoc);
    }
    this.print(letters("}"));
    this.needsSemicolon = false;
  }

  printDecls(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    kind: AstSKind,
    decls_: Lasting<Pinned<Decl>[]>,
    flags: u8,
    tlm: boolean,
  ): void {
    let keyword: Bytes;
    switch (kind) {
      case AstSKind.KVar:
        keyword = letters("var");
        break;
      case AstSKind.KLet:
        keyword = letters("let");
        break;
      case AstSKind.KConst:
        keyword = letters("const");
        break;
      case AstSKind.KUsing:
        keyword = letters("using");
        break;
      default:
        keyword = letters("await using");
        break;
    }
    this.print(keyword);
    this.printSpace();
    let decls = decls_;
    if (decls.length === 0) unreachable();
    const allowDestructuring = SAME_TARGET_BECOMES_DESTRUCTURING && !kindIsUsing(kind);
    let needsComma: boolean = false;
    while (decls.length !== 0) {
      if (needsComma) {
        this.print(letters(","));
        this.printSpace();
      }
      needsComma = true;
      if (allowDestructuring) {
        if (decls.length > 1) {
          const firstDecl = decls[0];
          const secondDecl = decls[1];
          const data = firstDecl.binding.data;
          if (data.kind === BKind.BIdentifier) {
            const firstBinding = data.value;
            const secondDeclData = secondDecl.binding.data;
            if (secondDeclData.kind === BKind.BIdentifier) {
              const secondBinding = secondDeclData.value;
              const targetValue = firstDecl.value;
              if (targetValue !== null) {
                const data = targetValue.data;
                if (data.kind === AstExprDataKind.EDot) {
                  const targetEDot = data.value;
                  const data2 = storeRefAsPtr<Pinned<Dot>>(targetEDot)!.target.data;
                  if (data2.kind === AstExprDataKind.EIdentifier) {
                    const targetId = data2.value;
                    if (storeRefAsPtr<Pinned<Dot>>(targetEDot)!.optionalChain === null) {
                      const symbols = this.renamer.symbols;
                      const targetRef = symbols.follow(targetId);
                      if (!(
                        !this.isStableDestructuringTarget(targetId, targetRef) ||
                        this.importRef(storeRefAsPtr<Pinned<Dot>>(targetEDot)!.target) !== null
                      )) {
                        if (!refEql(symbols.follow(storeRefGet(firstBinding).ref), targetRef)) {
                          const secondValue = secondDecl.value;
                          if (secondValue !== null) {
                            const data = secondValue.data;
                            if (data.kind === AstExprDataKind.EDot) {
                              const secondEDot = data.value;
                              const data2 = storeRefAsPtr<Pinned<Dot>>(secondEDot)!.target.data;
                              if (data2.kind === AstExprDataKind.EIdentifier) {
                                const secondId = data2.value;
                                if (!(
                                  storeRefAsPtr<Pinned<Dot>>(secondEDot)!.optionalChain !== null ||
                                  !refEql(symbols.follow(secondId), targetRef)
                                )) {
                                  let targetRebound = refEql(symbols.follow(storeRefGet(secondBinding).ref), targetRef);
                                  const tempBindings = pinned(this.temporaryBindings.taken());
                                  tempBindings.reserve(2);
                                  tempBindings.push(
                                    new AstBProperty(
                                      /* flags */ 0,
                                      /* key */ Expr.init(
                                        pinned(EString.init(storeRefAsPtr<Pinned<Dot>>(targetEDot)!.name)),
                                        storeRefAsPtr<Pinned<Dot>>(targetEDot)!.nameLoc,
                                        ownIntoDataStore,
                                      ),
                                      /* value */ decls[0].binding,
                                      /* defaultValue */ null,
                                    ),
                                  );
                                  tempBindings.push(
                                    new AstBProperty(
                                      /* flags */ 0,
                                      /* key */ Expr.init(
                                        pinned(EString.init(storeRefAsPtr<Pinned<Dot>>(secondEDot)!.name)),
                                        storeRefAsPtr<Pinned<Dot>>(secondEDot)!.nameLoc,
                                        ownIntoDataStore,
                                      ),
                                      /* value */ decls[1].binding,
                                      /* defaultValue */ null,
                                    ),
                                  );
                                  decls = subarray(decls, 2);
                                  while (decls.length !== 0 && !targetRebound) {
                                    const decl = decls[0];
                                    const data = decl.binding.data;
                                    if (data.kind !== BKind.BIdentifier) break;
                                    const binding = data.value;
                                    const value = decl.value;
                                    if (value === null) break;
                                    const data2 = value.data;
                                    if (data2.kind !== AstExprDataKind.EDot) break;
                                    const eDot = data2.value;
                                    const data3 = storeRefAsPtr<Pinned<Dot>>(eDot)!.target.data;
                                    if (data3.kind !== AstExprDataKind.EIdentifier) break;
                                    const id = data3.value;
                                    if (storeRefAsPtr<Pinned<Dot>>(eDot)!.optionalChain !== null || !refEql(symbols.follow(id), targetRef))
                                      break;
                                    targetRebound = refEql(symbols.follow(storeRefGet(binding).ref), targetRef);
                                    tempBindings.push(
                                      new AstBProperty(
                                        /* flags */ 0,
                                        /* key */ Expr.init(
                                          pinned(EString.init(storeRefAsPtr<Pinned<Dot>>(eDot)!.name)),
                                          storeRefAsPtr<Pinned<Dot>>(eDot)!.nameLoc,
                                          ownIntoDataStore,
                                        ),
                                        /* value */ decl.binding,
                                        /* defaultValue */ null,
                                      ),
                                    );
                                    decls = subarray(decls, 1);
                                  }
                                  const bObject = pinned(new BObject(tempBindings.all(), true, LOC_EMPTY));
                                  const binding: Binding = new Binding(storeRefAsPtr<Pinned<Dot>>(targetEDot)!.target.loc, {
                                    kind: BKind.BObject,
                                    value: storeRefFromBump<Pinned<BObject>>(bObject),
                                  });
                                  this.printBinding(binding, tlm);
                                  if (this.temporaryBindings.capacity() <= 0) {
                                    tempBindings.length = 0;
                                    this.temporaryBindings.become(tempBindings);
                                  }
                                  this.printWhitespacer(new Whitespacer(PRINT_DECLS_NORMAL, PRINT_DECLS_MINIFY));
                                  this.printExpr(storeRefAsPtr<Pinned<Dot>>(secondEDot)!.target, Level.Comma, flags);
                                  continue;
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
      this.printBinding(decls[0].binding, tlm);
      const value = decls[0].value;
      if (value !== null) {
        this.printWhitespacer(new Whitespacer(PRINT_DECLS_NORMAL_1, PRINT_DECLS_MINIFY_1));
        this.printExpr(value, Level.Comma, flags);
      }
      decls = subarray(decls, 1);
    }
  }

  /**
   * The group reads its target once where the declarators read it once
   * each, and a getter on the first property runs in between. The
   * target must be a declared symbol that nothing assigns, outside
   * `with` and direct `eval`, or a known pure global such as `Math`.
   */
  isStableDestructuringTarget(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    id: AstEIdentifier,
    targetRef: AstRef,
  ): boolean {
    if (identifierMustKeepDueToWithStmt(id)) return false;
    const symbol = this.renamer.symbols.getConst(targetRef);
    if (symbol === null) return false;
    if (symbol.hasBeenAssignedTo() || symbol.namespaceAlias !== null) return false;
    if (symbol.kind === AstSymbolKind.Unbound) return identifierCanBeRemovedIfUnused(id);
    return !symbol.mustNotBeRenamed();
  }

  addSourceMapping(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, location: Loc): void {
    "use inline";
    if (!this.generateSourceMap) return;
    this.sourceMapBuilder.addSourceMapping(location, this.writer.writerTraitSlice());
  }

  markObjectBrace(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    "use inline";
    if (!this.generateSourceMap || !this.options.codeCoverage) return;
    this.sourceMapBuilder.markObjectBrace();
  }

  addSourceMappingForName(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, location: Loc, name: Bytes, ref: AstRef): void {
    "use inline";
    if (!this.generateSourceMap) return;
    // TODO: esbuild does this to make the source map more accurate with E.NameOfSymbol
    this.addSourceMapping(location);
  }

  printSymbol(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, ref_: AstRef): void {
    // Invalid Symbol
    const name = this.nameForSymbol(ref_);
    this.printIdentifier(name);
  }

  printClauseAlias(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, alias: Bytes): void {
    if (!containsNonBmpCodePointOrIsInvalidIdentifier(alias)) {
      this.printSpaceBeforeIdentifier();
      this.printIdentifier(alias);
      return;
    }
    this.printStringLiteralUtf8(alias, false);
  }

  printFnArgs(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    openParenLoc: Loc | null,
    args: Lasting<Pinned<Arg>[]>,
    hasRestArg: boolean,
    isArrow: boolean,
  ): void {
    if (openParenLoc !== null) this.addSourceMapping(openParenLoc);
    this.print(letters("("));
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (i !== 0) {
        this.print(letters(","));
        this.printSpace();
      }
      if (hasRestArg && i + 1 === args.length) this.print(letters("..."));
      this.printBinding(arg.binding, false);
      const default_ = arg.default_;
      if (default_ !== null) {
        this.printWhitespacer(new Whitespacer(PRINT_FN_ARGS_NORMAL, PRINT_FN_ARGS_MINIFY));
        this.printExpr(default_, Level.Comma, exprFlagNone());
      }
    }
    this.print(letters(")"));
  }

  printFunc(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, func: Pinned<Fn>): void {
    this.printFnArgs(func.openParensLoc, sliceOf(func.args), (func.flags & (1 << FlagsFunction.HasRestArg)) !== 0, false);
    this.printSpace();
    this.printBlock(func.body.loc, sliceOf(func.body.stmts), null);
  }

  printClass(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, class_: Pinned<AstGClass>): void {
    const extends_ = class_.extends_;
    if (extends_ !== null) {
      this.print(letters(" extends"));
      this.printSpace();
      this.printExpr(extends_, levelSub(Level.New, 1), exprFlagNone());
    }
    this.printSpace();
    this.addSourceMapping(class_.bodyLoc);
    this.print(letters("{"));
    this.printNewline();
    this.indent();
    for (const property of sliceOf(class_.properties)) {
      this.printSemicolonIfNeeded();
      this.printIndent();
      if (property.kind === PropertyKind.ClassStaticBlock) {
        this.print(letters("static"));
        this.printSpace();
        const csb = property.classStaticBlockRef()!;
        this.printBlock(csb.loc, vecSlice<Vec<Stmt>, Stmt>(csb.stmts), null);
        this.printNewline();
        continue;
      }
      this.printProperty(property);
      if (property.value === null) {
        this.printSemicolonAfterStatement();
      } else {
        this.printNewline();
      }
    }
    this.needsSemicolon = false;
    this.unindent();
    this.printIndent();
    if (class_.closeBraceLoc > class_.bodyLoc) this.addSourceMapping(class_.closeBraceLoc);
    this.print(letters("}"));
  }

  printWhitespacer(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, spacer: Whitespacer): void {
    if (this.options.minifyWhitespace) {
      this.print(spacer.minify);
      return;
    }
    this.print(spacer.normal);
  }

  printNonNegativeFloat(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, float: number): void {
    // Is this actually an integer?
    // @setRuntimeSafety(false) / @setFloatMode(.optimized) have no Rust equivalent.
    const floored = Math.floor(+float);
    const remainder: number = float - floored;
    const isInteger = remainder === 0;
    if (float < Number(0xfffffffffffffn) && isInteger) {
      // In JavaScript, numbers are represented as 64 bit floats
      // However, they could also be signed or unsigned int 32 (when doing bit shifts)
      // In this case, it's always going to unsigned since that conversion has already happened.
      const val = u64OfFloat(float);
      // JSON.stringify prints every integer below 1e21 as plain digits.
      if (!this.isJson2) {
        const e = pow10Exp1e4To1e9(val);
        if (e !== null) {
          this.print(letters("1e"));
          this.print(oneByte((ch("0") + e) & 255));
          return;
        }
      }
      if (val <= 0xffffffffn) this.writer.ctx.buffer.list.addDigits(int(val));
      else this.print(itoa(val));
      return;
    }
    // `Display` for f64 emits the shortest digit string that
    // round-trips, never scientific notation.
    this.fmt(shownFloat64(float, null));
  }

  printStringCharactersUtf8(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, text: Bytes, quote: u8): void {
    "use inline";
    const writer = pinned(stdWriter(this.writer));
    writePreQuotedStringInner(text, writer, quote, this.asciiOnly, this.isJson2, Encoding.Utf8, ownWriteAll);
  }

  printStringCharactersUtf16(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, slice: Bytes, quote: u8): void {
    const writer = pinned(stdWriter(this.writer));
    writePreQuotedStringInner(slice, writer, quote, this.asciiOnly, this.isJson2, Encoding.Utf16, ownWriteAll);
  }

  isUnboundEvalIdentifier(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, value: Expr): boolean {
    const data = value.data;
    if (data.kind === AstExprDataKind.EIdentifier) {
      const ident = data.value;
      if (refIsSourceContentsSlice(ident)) return false;
      const symbol = this.renamer.symbols.getConst(this.renamer.symbols.follow(ident));
      if (symbol === null) return false;
      return symbol.kind === AstSymbolKind.Unbound && isText(symbol.originalName, "eval");
    }
    return false;
  }

  nameForSymbol(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, ref_: AstRef): Bytes {
    return this.renamer.nameForSymbol(ref_);
  }

  printRequireError(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, text: Bytes): void {
    "use cold";
    this.print(letters('(()=>{throw new Error("Cannot require module "+'));
    this.printStringLiteralUtf8(text, false);
    this.print(letters(");})()"));
  }

  importRecord(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, importRecordIndex: usize): Pinned<ImportRecord> {
    "use inline";
    // detached from `&self` so callers can interleave `&mut self` printing.
    return this.importRecords[importRecordIndex];
  }

  isDeferredRequire(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, ref_: AstRef): boolean {
    return (
      this.options.hasDeferredRequires &&
      !refIsSourceContentsSlice(ref_) &&
      this.renamer.symbols.getConst(ref_)?.isDeferredRequire() === true
    );
  }

  isUnboundIdentifier(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, expr: Expr): boolean {
    const data = expr.data;
    if (data.kind !== AstExprDataKind.EIdentifier) return false;
    const id = data.value;
    const symbol = this.renamer.symbols.getConst(this.renamer.symbols.follow(id));
    if (symbol === null) return false;
    return symbol.kind === AstSymbolKind.Unbound;
  }

  printRequireOrImportExpr(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    importRecordIndex: u32,
    wasUnwrappedRequire: boolean,
    leadingInteriorComments: Lasting<Comment[]>,
    importOptions: Expr,
    level_: Level,
    flags: u8,
  ): void {
    let level = level_;
    const wrap = levelGte(level, Level.New) || (flags & (1 << ExprFlag.ForbidCall)) !== 0;
    if (wrap) this.print(letters("("));
    const record = this.importRecord(importRecordIndex);
    const moduleType = this.options.moduleType;
    if (this.asciiOnly) {
      if (record.tag === AstImportRecordTag.Bun) {
        if (record.kind === ImportKind.Dynamic) {
          this.printSpaceBeforeIdentifier();
          this.print(letters("Promise.resolve(globalThis.Bun)"));
          if (wrap) this.print(letters(")"));
          return;
        }
        if ((record.kind as ImportKind) === ImportKind.Require || (record.kind as ImportKind) === ImportKind.Stmt) {
          this.printSpaceBeforeIdentifier();
          this.print(letters("globalThis.Bun"));
          if (wrap) this.print(letters(")"));
          return;
        }
      }
    }
    if (indexIsValid(record.sourceIndex)) {
      let meta = this.options.requireOrImportMetaForSource(record.sourceIndex, wasUnwrappedRequire);
      if ((flags & (1 << ExprFlag.ExprResultIsUnused)) !== 0) meta = meta.withExportsRef(REF_NONE);
      const wrapWithToEsm = (record.flags & FLAGS_WRAP_WITH_TO_ESM) !== 0;
      const namespaceUnused = (record.flags & FLAGS_NAMESPACE_UNUSED) !== 0;
      if (record.kind === ImportKind.Dynamic && meta.isWrapperAsync) {
        this.printSpaceBeforeIdentifier();
        this.printSymbol(meta.wrapperRef);
        this.print(letters("()"));
        if (refIsValid(meta.exportsRef)) {
          this.printDotThenPrefix();
          this.printSpaceBeforeIdentifier();
          if (namespaceUnused) {
            this.print(letters("({})"));
          } else {
            if (wrapWithToEsm) {
              this.printSymbol(this.options.toEsmRef);
              this.print(letters("("));
            }
            this.printSymbol(meta.exportsRef);
            if (wrapWithToEsm) this.printToEsmSuffix();
          }
          this.printDotThenSuffix();
        }
        if (wrap) this.print(letters(")"));
        return;
      }
      const hasSideEffects =
        refIsValid(meta.wrapperRef) ||
        refIsValid(meta.exportsRef) ||
        meta.wasUnwrappedRequire ||
        this.options.inputFilesForDevServer !== null;
      if (record.kind === ImportKind.Dynamic) {
        this.printSpaceBeforeIdentifier();
        this.print(letters("Promise.resolve()"));
        if (hasSideEffects) level = this.printDotThenPrefix();
      }
      if (wrapWithToEsm) {
        this.printSpaceBeforeIdentifier();
        this.printSymbol(this.options.toEsmRef);
        this.print(letters("("));
      }
      const wrapCommaOperator =
        refIsValid(meta.exportsRef) && refIsValid(meta.wrapperRef) && (levelGte(level, Level.Comma) || wrapWithToEsm);
      if (wrapCommaOperator) this.print(letters("("));
      const inputFiles = this.options.inputFilesForDevServer;
      if (inputFiles !== null) {
        this.printSpaceBeforeIdentifier();
        this.printSymbol(this.options.hmrRef);
        this.print(letters(".require("));
        const path = inputFiles[record.sourceIndex].path;
        this.printStringLiteralUtf8(path.pretty, false);
        this.print(letters(")"));
      } else if (!meta.wasUnwrappedRequire) {
        if (refIsValid(meta.wrapperRef)) {
          this.printSpaceBeforeIdentifier();
          this.printSymbol(meta.wrapperRef);
          this.print(letters("()"));
          if (refIsValid(meta.exportsRef)) {
            this.print(letters(","));
            this.printSpace();
          }
        }
        if (refIsValid(meta.exportsRef) && namespaceUnused) {
          this.print(refIsValid(meta.wrapperRef) ? letters("{}") : letters("({})"));
        } else if (refIsValid(meta.exportsRef)) {
          const wrapWithToCjs = (record.flags & FLAGS_WRAP_WITH_TO_COMMONJS) !== 0;
          this.printSpaceBeforeIdentifier();
          if (wrapWithToCjs) {
            this.printSymbol(this.options.toCommonjsRef);
            this.print(letters("("));
          }
          this.printSymbol(meta.exportsRef);
          if (wrapWithToCjs) this.print(letters(")"));
        }
      } else if (!refIsEmpty(meta.exportsRef)) {
        this.printSymbol(meta.exportsRef);
      }
      if (wrapCommaOperator) this.print(letters(")"));
      if (wrapWithToEsm) this.printToEsmSuffix();
      if (record.kind === ImportKind.Dynamic && hasSideEffects) this.printDotThenSuffix();
      if (wrap) this.print(letters(")"));
      return;
    }
    if (record.kind !== ImportKind.Dynamic) {
      this.printSpaceBeforeIdentifier();
      if (this.options.inlineRequireAndImportErrors) {
        if (record.path.isDisabled) {
          const other = FLAGS_HANDLES_IMPORT_ERRORS | FLAGS_WAS_UNRESOLVED;
          if ((record.flags & other) >>> 0 === other) {
            this.printRequireError(record.path.text);
            if (wrap) this.print(letters(")"));
            return;
          }
        }
        if (record.path.isDisabled) {
          this.printDisabledImport();
          if (wrap) this.print(letters(")"));
          return;
        }
      }
      const wrapWithToEsm = (record.flags & FLAGS_WRAP_WITH_TO_ESM) !== 0;
      if (moduleType === BundleEnumsFormat.InternalBakeDev) {
        this.printSpaceBeforeIdentifier();
        this.printSymbol(this.options.hmrRef);
        if (record.tag === AstImportRecordTag.Builtin) {
          this.print(letters(".requireBuiltin("));
        } else {
          this.print(letters(".require("));
        }
        this.printStringLiteralUtf8(record.path.pretty, false);
        this.print(letters(")"));
        if (wrap) this.print(letters(")"));
        return;
      }
      if (wrapWithToEsm) {
        this.printSpaceBeforeIdentifier();
        this.printSymbol(this.options.toEsmRef);
        this.print(letters("("));
      }
      if ((record.flags & FLAGS_CROSS_CHUNK_REQUIRE) !== 0) {
        const mi = this.getModuleInfo();
        if (mi !== null) mi.flags.containsImportMeta = true;
        this.print<Bytes>(letters("import.meta.require"));
      } else {
        const ref_ = this.options.requireRef;
        if (ref_ !== null) {
          this.printSymbol(ref_);
        } else {
          this.print(letters("require"));
        }
      }
      this.print(letters("("));
      this.printImportRecordPath(record);
      this.print(letters(")"));
      if ((record.flags & FLAGS_CROSS_CHUNK_REQUIRE_DEFAULT) !== 0) this.print(letters(".default"));
      if (wrapWithToEsm) this.printToEsmSuffix();
      if (wrap) this.print(letters(")"));
      return;
    }
    this.printSpaceBeforeIdentifier();
    const preload = (record.flags & FLAGS_IMPORTS_CHUNK) !== 0 && refIsValid(this.options.modulePreloadRef);
    const wrapPreload = preload && !wrap && levelGte(level, Level.Comma);
    if (preload) {
      if (wrapPreload) this.print(letters("("));
      this.printSymbol(this.options.modulePreloadRef);
      this.print(letters("("));
      this.printStringLiteralUtf8(record.path.pretty, false);
      this.print(letters("),"));
      this.printSpace();
    }
    const wrapWithToEsm = (record.flags & FLAGS_WRAP_WITH_TO_ESM) !== 0;
    if (moduleType !== BundleEnumsFormat.InternalBakeDev) {
      this.print<Bytes>(letters("import("));
      this.printImportRecordPath(record);
    } else {
      this.printSymbol(this.options.hmrRef);
      this.print(letters(".dynamicImport("));
      this.printStringLiteralUtf8(record.path.pretty, false);
    }
    if (!importOptions.isMissing() && (record.flags & FLAGS_IMPORTS_CHUNK) === 0) {
      this.printWhitespacer(new Whitespacer(PRINT_REQUIRE_OR_IMPORT_EXPR_NORMAL, PRINT_REQUIRE_OR_IMPORT_EXPR_MINIFY));
      this.printExpr(importOptions, Level.Comma, 0);
    }
    this.print(letters(")"));
    // For CJS modules, unwrap the default export and convert to ESM
    if (wrapWithToEsm) {
      this.print(letters(".then((m)=>"));
      this.printSymbol(this.options.toEsmRef);
      this.print(letters("(m.default"));
      if (this.options.inputModuleType === ModuleType.Esm) this.print(letters(",1"));
      this.print(letters("))"));
    }
    if (wrap || wrapPreload) {
      this.print(letters(")"));
    }
  }

  /**
   * Closes a `__toESM(` call: `, 1` (`isNodeMode`) for an ES module by
   * type, then `)`.
   */
  printToEsmSuffix(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    if (this.options.inputModuleType === ModuleType.Esm) {
      this.print(letters(","));
      this.printSpace();
      this.print(letters("1"));
    }
    this.print(letters(")"));
  }

  printPure(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    "use inline";
    if (this.options.printDceAnnotations) {
      this.printWhitespacer(new Whitespacer(PRINT_PURE_NORMAL, PRINT_PURE_MINIFY));
    }
  }

  printStringLiteralEString(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    str: Pinned<EString>,
    allowBacktick: boolean,
  ): void {
    const quote = printerBestQuoteCharForEString(str, allowBacktick, this.isJson2);
    this.print<u8>(quote);
    this.printStringCharactersEString(str, quote);
    this.print<u8>(quote);
  }

  printStringLiteralUtf8(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, str: Bytes, allowBacktick: boolean): void {
    // WTF-8 = UTF-8 plus surrogate code points (U+D800..U+DFFF as
    // `ED A0 80`..`ED BF BF`), so validate UTF-8 shape minus the
    // surrogate exclusion.
    const quote = !this.isJson2 ? bestQuoteCharForString(str, allowBacktick) : ch('"');
    this.print<u8>(quote);
    this.printStringCharactersUtf8(str, quote);
    this.print<u8>(quote);
  }

  printClauseItem(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, clauseItem: Pinned<ClauseItem>): void {
    this.printClauseItemAs(clauseItem, ClauseItemAs.Import);
  }

  printExportClauseItem(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, clauseItem: Pinned<ClauseItem>): void {
    this.printClauseItemAs(clauseItem, ClauseItemAs.Export);
  }

  printExportFromClauseItem(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, clauseItem: Pinned<ClauseItem>): void {
    this.printClauseItemAs(clauseItem, ClauseItemAs.ExportFrom);
  }

  printClauseItemAs(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    clauseItem: Pinned<ClauseItem>,
    as_: ClauseItemAs,
  ): void {
    const name = this.nameForSymbol(clauseItem.name.ref_);
    switch (as_) {
      case ClauseItemAs.Import:
        if (isSame(name, clauseItem.alias)) {
          this.printIdentifier(name);
          return;
        }
        this.printClauseAlias(clauseItem.alias);
        this.print(letters(" as "));
        this.addSourceMapping(clauseItem.aliasLoc);
        this.printIdentifier(name);
        return;
      case ClauseItemAs.Var:
        this.printClauseAlias(clauseItem.alias);
        if (!isSame(name, clauseItem.alias)) {
          this.print(letters(":"));
          this.printSpace();
          this.printIdentifier(name);
          return;
        }
        return;
      case ClauseItemAs.Export:
        this.printIdentifier(name);
        if (!isSame(name, clauseItem.alias)) {
          this.print(letters(" as "));
          this.addSourceMapping(clauseItem.aliasLoc);
          this.printClauseAlias(clauseItem.alias);
          return;
        }
        return;
      default: {
        // In `export { x } from 'mod'`, the "name" on the left of `as`
        // refers to an export of the other module, not a local binding.
        // It's stored as the raw source text on `item.original_name`
        // (ECMAScript allows this to be a string literal like `"a b c"`)
        // and the item's ref points to a synthesized intermediate symbol
        // whose display name may be mangled by a minifier. We must print
        // `original_name` via `printClauseAlias` so string literals stay
        // quoted and mangling can't corrupt the foreign-module name.
        const original = clauseItem.originalName;
        const fromName = original.length !== 0 ? original : name;
        this.printClauseAlias(fromName);
        if (!isSame(fromName, clauseItem.alias)) {
          this.print(letters(" as "));
          this.addSourceMapping(clauseItem.aliasLoc);
          this.printClauseAlias(clauseItem.alias);
          return;
        }
        return;
      }
    }
  }

  canPrintIdentifierUtf16(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, name: Lasting<u16[]>): boolean {
    "use inline";
    if (this.asciiOnly || ASCII_ONLY_ALWAYS_ON_UNLESS_MINIFYING) return isLatin1IdentifierU16(name);
    return isIdentifierUtf16(name);
  }

  printRawTemplateLiteral(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, bytes: Bytes): void {
    if (this.isJson2 || !this.asciiOnly) {
      this.print(bytes);
      return;
    }
    // Translate any non-ASCII to unicode escape sequences
    // Note that this does not correctly handle malformed template literal strings
    // template literal strings can contain invalid unicode code points
    // and pretty much anything else
    //
    // we use WTF-8 here, but that's still not good enough.
    //
    let asciiStart: usize = 0;
    let isAscii2: boolean = false;
    const iter = NewCodePointIterator.init(bytes);
    let cursor = Cursor.default();
    for (;;) {
      const ref = new Ref<Cursor>(cursor);
      const result = iter.next(ref);
      cursor = ref.value;
      if (!result) break;
      if (cursor.c >>> 0 <= 126) {
        // unlike other versions, we only want to mutate > 0x7F
        if (!isAscii2) {
          asciiStart = cursor.i;
          isAscii2 = true;
        }
      } else {
        if (isAscii2) {
          this.print(cut(bytes, asciiStart, cursor.i));
          isAscii2 = false;
        }
        const c = cursor.c >>> 0;
        if (c <= 0xffff) {
          this.print(bmpEscape(c));
        } else {
          this.print(letters("\\u{"));
          this.fmt(cursor.c.toString(16));
          this.print(letters("}"));
        }
      }
    }
    if (isAscii2) {
      this.print(cut(bytes, asciiStart));
    }
  }

  checkStackOverflow(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): true | ThrownJsPrinterErrorError {
    "use inline";
    if (this.stackOverflowed) {
      return new ThrownJsPrinterErrorError({ kind: ErrorKind.StackOverflow });
    }
    return true;
  }

  printExpr(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, expr: Expr, level: Level, inFlags: u8): void {
    if (!isSafeToRecurse(this.stackCheck)) {
      this.stackOverflowed = true;
      return;
    }
    let flags: u8 = inFlags;
    const data = expr.data;
    {
      let e: boolean;
      arm: {
        switch (data.kind) {
          case AstExprDataKind.EMissing:
            return;
          case AstExprDataKind.EUndefined:
            this.addSourceMapping(expr.loc);
            this.printUndefined(expr.loc, level);
            return;
          case AstExprDataKind.ESuper:
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            this.print(letters("super"));
            return;
          case AstExprDataKind.ENull:
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            this.print(letters("null"));
            return;
          case AstExprDataKind.EThis:
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            this.print(letters("this"));
            return;
          case AstExprDataKind.ESpread: {
            const e = data.value;
            this.addSourceMapping(expr.loc);
            this.print(letters("..."));
            this.printExpr(storeRefAsPtr<Pinned<Spread>>(e)!.value, Level.Comma, exprFlagNone());
            return;
          }
          case AstExprDataKind.ENewTarget:
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            this.print(letters("new.target"));
            return;
          case AstExprDataKind.EImportMeta:
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            if (this.options.moduleType === BundleEnumsFormat.InternalBakeDev) {
              this.printSymbol(this.options.hmrRef);
              this.print(letters(".importMeta"));
              return;
            }
            if (!refIsValid(this.options.importMetaRef)) {
              const mi = this.getModuleInfo();
              if (mi !== null) mi.flags.containsImportMeta = true;
              this.print<Bytes>(letters("import.meta"));
              return;
            }
            this.printSymbol(this.options.importMetaRef);
            return;
          case AstExprDataKind.EImportMetaMain: {
            const data2 = data.value;
            if (this.options.moduleType === BundleEnumsFormat.Esm && this.options.target !== Target.Node) {
              const wrap = data2 && levelGte(level, Level.Prefix);
              if (wrap) this.print(letters("("));
              if (data2) {
                this.addSourceMapping(expr.loc);
                this.print(letters("!"));
              } else {
                this.printSpaceBeforeIdentifier();
                this.addSourceMapping(expr.loc);
              }
              const mi = this.getModuleInfo();
              if (mi !== null) mi.flags.containsImportMeta = true;
              this.print<Bytes>(letters("import.meta.main"));
              if (wrap) {
                this.print(letters(")"));
                return;
              }
              return;
            }
            const wrap = levelGte(level, Level.Equals);
            if (wrap) this.print(letters("("));
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            const require = this.options.requireRef;
            if (require !== null) {
              this.printSymbol(require);
            } else {
              this.print(letters("require"));
            }
            if (data2) {
              this.printWhitespacer(new Whitespacer(PRINT_EXPR_NORMAL, PRINT_EXPR_MINIFY));
            } else {
              this.printWhitespacer(new Whitespacer(PRINT_EXPR_NORMAL_1, PRINT_EXPR_MINIFY_1));
            }
            if (this.options.target === Target.Node) {
              const require = this.options.requireRef;
              if (require !== null) {
                this.printSymbol(require);
                this.print(letters(".module"));
              } else {
                this.print(letters("module"));
              }
            } else if (refIsValid(this.options.commonjsModuleRef)) {
              this.printSymbol(this.options.commonjsModuleRef);
            } else {
              this.print(letters("module"));
            }
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.ESpecial: {
            const special = data.value;
            switch (special.kind) {
              case SpecialKind.ModuleExports:
                this.printSpaceBeforeIdentifier();
                this.addSourceMapping(expr.loc);
                if (this.options.commonjsModuleExportsAssignedDeoptimized) {
                  if (refIsValid(this.options.commonjsModuleRef)) {
                    this.printSymbol(this.options.commonjsModuleRef);
                  } else {
                    this.print(letters("module"));
                  }
                  this.print(letters(".exports"));
                  return;
                }
                this.printSymbol(this.options.commonjsNamedExportsRef);
                return;
              case SpecialKind.HotEnabled:
                this.printSymbol(this.options.hmrRef);
                this.print(letters(".indirectHot"));
                return;
              case SpecialKind.HotData:
                this.printSymbol(this.options.hmrRef);
                this.print(letters(".data"));
                return;
              case SpecialKind.HotAccept:
                this.printSymbol(this.options.hmrRef);
                this.print(letters(".accept"));
                return;
              case SpecialKind.HotAcceptVisited:
                this.printSymbol(this.options.hmrRef);
                this.print(letters(".acceptSpecifiers"));
                return;
              case SpecialKind.HotDisabled:
                this.printExpr(new Expr(expr.loc, { kind: AstExprDataKind.EUndefined, value: new Undefined() }), level, inFlags);
                return;
              case SpecialKind.ResolvedSpecifierString: {
                const index = special.value;
                this.printStringLiteralUtf8(this.importRecord(index).path.pretty, true);
                return;
              }
            }
            unreachable();
          }
          case AstExprDataKind.ECommonjsExportIdentifier:
            this.printCommonjsExportIdentifier(data.value, expr.loc, false);
            return;
          case AstExprDataKind.ENew: {
            const e = data.value;
            const hasPureComment =
              storeRefAsPtr<Pinned<New>>(e)!.canBeUnwrappedIfUnused === CallUnwrap.IfUnused && this.options.printDceAnnotations;
            const wrap = levelGte(level, Level.Call) || (hasPureComment && levelGte(level, Level.Postfix));
            if (wrap) this.print(letters("("));
            if (hasPureComment) this.printPure();
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            this.print(letters("new"));
            this.printSpace();
            this.printExpr(storeRefAsPtr<Pinned<New>>(e)!.target, Level.New, exprFlagForbidCall());
            const args = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<New>>(e)!.args);
            if (args.length !== 0 || levelGte(level, Level.Postfix)) {
              this.print(letters("("));
              if (args.length !== 0) {
                this.printExpr(args[0], Level.Comma, exprFlagNone());
                for (let i = 1; i < args.length; i++) {
                  const arg = args[i];
                  this.print(letters(","));
                  this.printSpace();
                  this.printExpr(arg, Level.Comma, exprFlagNone());
                }
              }
              if (storeRefAsPtr<Pinned<New>>(e)!.closeParensLoc > expr.loc)
                this.addSourceMapping(storeRefAsPtr<Pinned<New>>(e)!.closeParensLoc);
              this.print(letters(")"));
            }
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.ECall: {
            const e = data.value;
            let wrap: boolean = levelGte(level, Level.New) || (flags & (1 << ExprFlag.ForbidCall)) !== 0;
            let targetFlags: u8 = exprFlagNone();
            if (storeRefAsPtr<Pinned<Call>>(e)!.optionalChain === null) {
              targetFlags = exprFlagHasNonOptionalChainParent();
            } else if ((flags & (1 << ExprFlag.HasNonOptionalChainParent)) !== 0) {
              wrap = true;
            }
            const hasPureComment =
              storeRefAsPtr<Pinned<Call>>(e)!.canBeUnwrappedIfUnused === CallUnwrap.IfUnused && this.options.printDceAnnotations;
            if (hasPureComment && levelGte(level, Level.Postfix)) wrap = true;
            if (wrap) this.print(letters("("));
            if (hasPureComment) {
              const wasStmtStart = this.stmtStart === this.writer.written();
              this.printPure();
              if (wasStmtStart) this.stmtStart = this.writer.written();
            }
            const isUnboundEval =
              storeRefAsPtr<Pinned<Call>>(e)!.kind !== CallKind.DirectEval &&
              this.isUnboundEvalIdentifier(storeRefAsPtr<Pinned<Call>>(e)!.target) &&
              storeRefAsPtr<Pinned<Call>>(e)!.optionalChain === null;
            if (isUnboundEval) {
              this.print(letters("(0,"));
              this.printSpace();
              this.printExpr(storeRefAsPtr<Pinned<Call>>(e)!.target, Level.Postfix, exprFlagNone());
              this.print(letters(")"));
            } else {
              this.printCallee(storeRefAsPtr<Pinned<Call>>(e)!.target, targetFlags);
            }
            if (storeRefAsPtr<Pinned<Call>>(e)!.optionalChain === OptionalChain.Start) this.print(letters("?."));
            this.print(letters("("));
            const args = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<Call>>(e)!.args);
            if (args.length !== 0) {
              this.printExpr(args[0], Level.Comma, exprFlagNone());
              for (let i = 1; i < args.length; i++) {
                const arg = args[i];
                this.print(letters(","));
                this.printSpace();
                this.printExpr(arg, Level.Comma, exprFlagNone());
              }
            }
            if (storeRefAsPtr<Pinned<Call>>(e)!.closeParenLoc > expr.loc)
              this.addSourceMapping(storeRefAsPtr<Pinned<Call>>(e)!.closeParenLoc);
            this.print(letters(")"));
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.ERequireMain: {
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            const requireRef = this.options.requireRef;
            if (requireRef !== null) {
              this.printSymbol(requireRef);
              this.print(letters(".main"));
              return;
            }
            if (this.options.moduleType === BundleEnumsFormat.InternalBakeDev) {
              this.print(letters("false"));
              return;
            }
            this.print(letters("require.main"));
            return;
          }
          case AstExprDataKind.ERequireCallTarget: {
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            const requireRef = this.options.requireRef;
            if (requireRef !== null) {
              this.printSymbol(requireRef);
              return;
            }
            if (this.options.moduleType === BundleEnumsFormat.InternalBakeDev) {
              this.printSymbol(this.options.hmrRef);
              this.print(letters(".require"));
              return;
            }
            this.print(letters("require"));
            return;
          }
          case AstExprDataKind.ERequireResolveCallTarget: {
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            const requireRef = this.options.requireRef;
            if (requireRef !== null) {
              this.printSymbol(requireRef);
              this.print(letters(".resolve"));
              return;
            }
            if (this.options.moduleType === BundleEnumsFormat.InternalBakeDev) {
              this.printSymbol(this.options.hmrRef);
              this.print(letters(".requireResolve"));
              return;
            }
            this.print(letters("require.resolve"));
            return;
          }
          case AstExprDataKind.ERequireString: {
            const e = data.value;
            this.addSourceMapping(expr.loc);
            this.printRequireOrImportExpr(e.importRecordIndex, genericIndexOptionalIsSome(e.unwrappedId), [], EXPR_EMPTY, level, flags);
            return;
          }
          case AstExprDataKind.ERequireResolveString: {
            const e = data.value;
            const wrap = levelGte(level, Level.New) || (flags & (1 << ExprFlag.ForbidCall)) !== 0;
            if (wrap) this.print(letters("("));
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            const requireRef = this.options.requireRef;
            if (requireRef !== null) {
              this.printSymbol(requireRef);
              this.print(letters(".resolve"));
            } else if (this.options.moduleType === BundleEnumsFormat.InternalBakeDev) {
              this.printSymbol(this.options.hmrRef);
              this.print(letters(".requireResolve"));
            } else {
              this.print(letters("require.resolve"));
            }
            this.print(letters("("));
            this.printStringLiteralUtf8(this.importRecord(e).path.text, true);
            this.print(letters(")"));
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.EImport: {
            const e = data.value;
            if (storeRefAsPtr<Pinned<AstEImport>>(e)!.isImportRecordNull()) {
              const wrap = levelGte(level, Level.New) || (flags & (1 << ExprFlag.ForbidCall)) !== 0;
              if (wrap) this.print(letters("("));
              this.printSpaceBeforeIdentifier();
              this.addSourceMapping(expr.loc);
              if (this.options.moduleType === BundleEnumsFormat.InternalBakeDev) {
                this.printSymbol(this.options.hmrRef);
                this.print(letters(".dynamicImport("));
              } else {
                this.print<Bytes>(letters("import("));
              }
              this.printExpr(storeRefAsPtr<Pinned<AstEImport>>(e)!.expr, Level.Comma, exprFlagNone());
              if (!storeRefAsPtr<Pinned<AstEImport>>(e)!.options.isMissing()) {
                this.printWhitespacer(new Whitespacer(PRINT_EXPR_NORMAL_2, PRINT_EXPR_MINIFY_2));
                this.printExpr(storeRefAsPtr<Pinned<AstEImport>>(e)!.options, Level.Comma, 0);
              }
              this.print(letters(")"));
              if (wrap) {
                this.print(letters(")"));
                return;
              }
              return;
            }
            this.addSourceMapping(expr.loc);
            this.printRequireOrImportExpr(
              storeRefAsPtr<Pinned<AstEImport>>(e)!.importRecordIndex,
              false,
              [],
              storeRefAsPtr<Pinned<AstEImport>>(e)!.options,
              level,
              flags,
            );
            return;
          }
          case AstExprDataKind.EDot: {
            const e = data.value;
            const isOptionalChain = storeRefAsPtr<Pinned<Dot>>(e)!.optionalChain === OptionalChain.Start;
            let wrap: boolean = false;
            if (storeRefAsPtr<Pinned<Dot>>(e)!.optionalChain === null) {
              flags = (flags | (1 << ExprFlag.HasNonOptionalChainParent)) & 255;
              const inlined = this.tryToGetImportedEnumValue(storeRefAsPtr<Pinned<Dot>>(e)!.target, storeRefAsPtr<Pinned<Dot>>(e)!.name);
              if (inlined !== null) {
                this.printInlinedEnum(inlined, storeRefAsPtr<Pinned<Dot>>(e)!.name, level);
                return;
              }
              if (storeRefAsPtr<Pinned<Dot>>(e)!.isImportPropertyUse) {
                const binding = this.importMemberBinding(storeRefAsPtr<Pinned<Dot>>(e)!.target, storeRefAsPtr<Pinned<Dot>>(e)!.name);
                if (binding !== null) {
                  this.printExpr(binding, level, flags);
                  return;
                }
              }
            } else {
              if ((flags & (1 << ExprFlag.HasNonOptionalChainParent)) !== 0) {
                wrap = true;
                this.print(letters("("));
              }
              flags = flags & ~(1 << ExprFlag.HasNonOptionalChainParent) & 255;
            }
            flags = flags & ((((1 << ExprFlag.HasNonOptionalChainParent) & 255) | ((1 << ExprFlag.ForbidCall) & 255)) & 255) & 255;
            this.printExpr(storeRefAsPtr<Pinned<Dot>>(e)!.target, Level.Postfix, flags);
            if (isIdentifier(storeRefAsPtr<Pinned<Dot>>(e)!.name)) {
              if (isOptionalChain) {
                this.print(letters("?."));
              } else {
                if (this.prevNumEnd === this.writer.written()) this.print(letters(" "));
                this.print(letters("."));
              }
              this.addSourceMapping(storeRefAsPtr<Pinned<Dot>>(e)!.nameLoc);
              this.printIdentifier(storeRefAsPtr<Pinned<Dot>>(e)!.name);
            } else {
              if (isOptionalChain) {
                this.print(letters("?.["));
              } else {
                this.print(letters("["));
              }
              this.printStringLiteralUtf8(storeRefAsPtr<Pinned<Dot>>(e)!.name, false);
              this.print(letters("]"));
            }
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.EIndex: {
            const e = data.value;
            let wrap: boolean = false;
            if (storeRefAsPtr<Pinned<Index>>(e)!.optionalChain === null) {
              flags = (flags | (1 << ExprFlag.HasNonOptionalChainParent)) & 255;
              const str = dataAsEString(storeRefAsPtr<Pinned<Index>>(e)!.index.data);
              if (str !== null) {
                const flattened = storeRefAsPtr<Pinned<EString>>(str)!.flattened();
                const x = flattened.kind === FlattenedKind.Borrowed ? flattened.value : flattened.value;
                if (x.isUtf8()) {
                  const target = storeRefAsPtr<Pinned<Index>>(e)!.target;
                  const flattenedX = flattened.kind === FlattenedKind.Borrowed ? flattened.value : flattened.value;
                  const value = this.tryToGetImportedEnumValue(target, flattenedX.slice8());
                  if (value !== null) {
                    const x = flattened.kind === FlattenedKind.Borrowed ? flattened.value : flattened.value;
                    this.printInlinedEnum(value, x.slice8(), level);
                    return;
                  }
                }
              }
              if (storeRefAsPtr<Pinned<Index>>(e)!.isImportPropertyUse) {
                const str = dataAsEString(storeRefAsPtr<Pinned<Index>>(e)!.index.unwrapInlined().data);
                if (str !== null) {
                  const flattened = storeRefAsPtr<Pinned<EString>>(str)!.flattened();
                  const x = flattened.kind === FlattenedKind.Borrowed ? flattened.value : flattened.value;
                  if (x.isUtf8()) {
                    const target = storeRefAsPtr<Pinned<Index>>(e)!.target;
                    const flattenedX = flattened.kind === FlattenedKind.Borrowed ? flattened.value : flattened.value;
                    const binding = this.importMemberBinding(target, flattenedX.slice8());
                    if (binding !== null) {
                      this.printExpr(binding, level, flags);
                      return;
                    }
                  }
                }
              }
            } else {
              if ((flags & (1 << ExprFlag.HasNonOptionalChainParent)) !== 0) {
                wrap = true;
                this.print(letters("("));
              }
              flags = flags & ~(1 << ExprFlag.HasNonOptionalChainParent) & 255;
            }
            flags = flags & ~(1 << ExprFlag.IsFollowedByOf) & 255;
            this.printExpr(storeRefAsPtr<Pinned<Index>>(e)!.target, Level.Postfix, flags);
            const isOptionalChainStart = storeRefAsPtr<Pinned<Index>>(e)!.optionalChain === OptionalChain.Start;
            if (isOptionalChainStart) this.print(letters("?."));
            const data2 = storeRefAsPtr<Pinned<Index>>(e)!.index.data;
            if (data2.kind === AstExprDataKind.EPrivateIdentifier) {
              const priv_ = data2.value;
              if (!isOptionalChainStart) this.print(letters("."));
              this.addSourceMapping(storeRefAsPtr<Pinned<Index>>(e)!.index.loc);
              this.printSymbol(priv_);
            } else {
              this.print(letters("["));
              this.addSourceMapping(storeRefAsPtr<Pinned<Index>>(e)!.index.loc);
              this.printExpr(storeRefAsPtr<Pinned<Index>>(e)!.index, Level.Lowest, exprFlagNone());
              this.print(letters("]"));
            }
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.EIf: {
            const e = data.value;
            const wrap = levelGte(level, Level.Conditional);
            if (wrap) {
              this.print(letters("("));
              flags = flags & ~(1 << ExprFlag.ForbidIn) & 255;
            }
            this.printExpr(storeRefAsPtr<Pinned<AstEIf>>(e)!.test, Level.Conditional, flags);
            this.printSpace();
            this.print(letters("?"));
            this.printSpace();
            this.printExpr(storeRefAsPtr<Pinned<AstEIf>>(e)!.yes, Level.Yield, exprFlagNone());
            this.printSpace();
            this.print(letters(":"));
            this.printSpace();
            flags = (flags | (1 << ExprFlag.ForbidIn)) & 255;
            this.printExpr(storeRefAsPtr<Pinned<AstEIf>>(e)!.no, Level.Yield, flags);
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.EArrow: {
            const e = data.value;
            const wrap = levelGte(level, Level.Assign);
            if (wrap) this.print(letters("("));
            if (storeRefAsPtr<Pinned<Arrow>>(e)!.isAsync) {
              this.addSourceMapping(expr.loc);
              this.printSpaceBeforeIdentifier();
              this.print(letters("async"));
              this.printSpace();
            }
            this.printFnArgs(
              storeRefAsPtr<Pinned<Arrow>>(e)!.isAsync ? null : expr.loc,
              storeRefAsPtr<Pinned<Arrow>>(e)!.args,
              storeRefAsPtr<Pinned<Arrow>>(e)!.hasRestArg,
              true,
            );
            this.printWhitespacer(new Whitespacer(PRINT_EXPR_NORMAL_3, PRINT_EXPR_MINIFY_3));
            let wasPrinted: boolean = false;
            if (storeRefAsPtr<Pinned<Arrow>>(e)!.body.stmts.length === 1 && storeRefAsPtr<Pinned<Arrow>>(e)!.preferExpr) {
              const data = sliceOf(storeRefAsPtr<Pinned<Arrow>>(e)!.body.stmts)[0].data;
              if (data.kind === AstStmtDataKind.SReturn) {
                const ret = data.value;
                const val = storeRefAsPtr<Pinned<Return>>(ret)!.value;
                if (val !== null) {
                  this.arrowExprStart = this.writer.written();
                  this.printExpr(val, Level.Comma, (1 << ExprFlag.ForbidIn) & 255);
                  wasPrinted = true;
                }
              }
            }
            if (!wasPrinted)
              this.printBlock(storeRefAsPtr<Pinned<Arrow>>(e)!.body.loc, sliceOf(storeRefAsPtr<Pinned<Arrow>>(e)!.body.stmts), null);
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.EFunction: {
            const e = data.value;
            const n = this.writer.written();
            const wrap = this.stmtStart === n || this.exportDefaultStart === n;
            if (wrap) this.print(letters("("));
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            const function_ = storeRefAsPtr<Pinned<EFunction>>(e)!;
            if ((function_.func.flags & (1 << FlagsFunction.IsAsync)) !== 0) this.print(letters("async "));
            this.print(letters("function"));
            const function2 = storeRefAsPtr<Pinned<EFunction>>(e)!;
            if ((function2.func.flags & (1 << FlagsFunction.IsGenerator)) !== 0) {
              this.print(letters("*"));
              this.printSpace();
            }
            const sym = storeRefAsPtr<Pinned<EFunction>>(e)!.func.name;
            if (sym !== null) {
              this.printSpaceBeforeIdentifier();
              this.addSourceMapping(sym.loc);
              this.printSymbol(sym.ref_);
            }
            this.printFunc(storeRefAsPtr<Pinned<EFunction>>(e)!.func);
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.EClass: {
            const e = data.value;
            const n = this.writer.written();
            const wrap = this.stmtStart === n || this.exportDefaultStart === n;
            if (wrap) this.print(letters("("));
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            this.print(letters("class"));
            const name = storeRefAsPtr<Pinned<AstGClass>>(e)!.className;
            if (name !== null) {
              this.print(letters(" "));
              this.addSourceMapping(name.loc);
              this.printSymbol(name.ref_);
            }
            this.printClass(storeRefAsPtr<Pinned<AstGClass>>(e)!);
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.EArray: {
            const e = data.value;
            this.addSourceMapping(expr.loc);
            this.print(letters("["));
            const items = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(e)!.items);
            if (items.length !== 0) {
              if (!storeRefAsPtr<EArray>(e)!.isSingleLine) this.indent();
              for (let i = 0; i < items.length; i++) {
                const item = items[i];
                if (i !== 0) {
                  this.print(letters(","));
                  if (storeRefAsPtr<EArray>(e)!.isSingleLine) this.printSpace();
                }
                if (!storeRefAsPtr<EArray>(e)!.isSingleLine) {
                  this.printNewline();
                  this.printIndent();
                }
                this.printExpr(item, Level.Comma, exprFlagNone());
                if (i === items.length - 1 && item.data.kind === AstExprDataKind.EMissing) this.print(letters(","));
              }
              if (!storeRefAsPtr<EArray>(e)!.isSingleLine) {
                this.unindent();
                this.printNewline();
                this.printIndent();
              }
            }
            if (storeRefAsPtr<EArray>(e)!.closeBracketLoc > expr.loc) this.addSourceMapping(storeRefAsPtr<EArray>(e)!.closeBracketLoc);
            // Make sure there's a comma after trailing missing items
            this.print(letters("]"));
            return;
          }
          case AstExprDataKind.EObject: {
            const e = data.value;
            const n = this.writer.written();
            const wrap = !this.isJson2 && (this.stmtStart === n || this.arrowExprStart === n);
            const props = vecSlice<Vec<Pinned<AstGProperty>>, Pinned<AstGProperty>>(storeRefAsPtr<EObject>(e)!.properties);
            const isLazy = this.options.hasDeferredRequires && props.some(x => (x.flags & (1 << AstProperty.IsDeferredRequire)) !== 0);
            if (wrap) this.print(letters("("));
            if (isLazy) {
              this.printSpaceBeforeIdentifier();
              this.print(letters("$Bun_lazy("));
            }
            this.addSourceMapping(expr.loc);
            this.markObjectBrace();
            this.print(letters("{"));
            if (props.length !== 0) {
              if (!storeRefAsPtr<EObject>(e)!.isSingleLine || this.isJson2) this.indent();
              if (storeRefAsPtr<EObject>(e)!.isSingleLine && !this.isJson2) {
                this.printSpace();
              } else {
                this.printNewline();
                this.printIndent();
              }
              this.printProperty(props[0]);
              if (props.length > 1) {
                for (let i = 1; i < props.length; i++) {
                  const property = props[i];
                  this.print(letters(","));
                  if (storeRefAsPtr<EObject>(e)!.isSingleLine && !this.isJson2) {
                    this.printSpace();
                  } else {
                    this.printNewline();
                    this.printIndent();
                  }
                  this.printProperty(property);
                }
              }
              if (storeRefAsPtr<EObject>(e)!.isSingleLine && !this.isJson2) {
                this.printSpace();
              } else {
                this.unindent();
                this.printNewline();
                this.printIndent();
              }
            }
            if (storeRefAsPtr<EObject>(e)!.closeBraceLoc > expr.loc) {
              this.addSourceMapping(storeRefAsPtr<EObject>(e)!.closeBraceLoc);
              this.markObjectBrace();
            }
            this.print(letters("}"));
            if (isLazy) {
              for (const key of props) {
                if ((key.flags & (1 << AstProperty.IsDeferredRequire)) === 0) continue;
                const key2 = key.key;
                if (key2 === null) continue;
                this.print(letters(","));
                this.printExpr(key2, Level.Comma, exprFlagNone());
              }
              this.print(letters(")"));
            }
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.EObjectJSON: {
            const e = storeRefGet2(data.value);
            const n = this.writer.written();
            const wrap = !this.isJson2 && (this.stmtStart === n || this.arrowExprStart === n);
            if (wrap) this.print(letters("("));
            this.addSourceMapping(expr.loc);
            this.printObjectJson(e);
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.EArrayJSON: {
            const e = data.value;
            this.addSourceMapping(expr.loc);
            this.printArrayJson(storeRefGet2(e));
            return;
          }
          case AstExprDataKind.EBoolean:
            e = data.value;
            break arm;
          case AstExprDataKind.EBranchBoolean:
            e = data.value;
            break arm;
          case AstExprDataKind.EString: {
            const e = data.value;
            // The `--no-bundle` data-loader path prints the TOML AST
            // as-is; the bundler lowers these to a real call first.
            const kind = storeRefAsPtr<Pinned<EString>>(e)!.tomlDatetime;
            if (kind !== null) {
              const wrap = levelGte(level, Level.New) || (flags & (1 << ExprFlag.ForbidCall)) !== 0;
              if (wrap) this.print(letters("("));
              this.printSpaceBeforeIdentifier();
              this.addSourceMapping(expr.loc);
              this.print(letters("Temporal."));
              this.print(tomlDateTimeKindTemporalClass(kind));
              this.print(letters('.from("'));
              this.print(storeRefAsPtr<Pinned<EString>>(e)!.slice8());
              this.print(letters('")'));
              if (wrap) this.print(letters(")"));
              return;
            }
            const flattened = storeRefAsPtr<Pinned<EString>>(e)!.flattened();
            this.addSourceMapping(expr.loc);
            // If this was originally a template literal, print it as one as long as we're not minifying.
            // One that is a whole statement stays a template literal: as a string it could be a directive.
            const x = flattened.kind === FlattenedKind.Borrowed ? flattened.value : flattened.value;
            if (
              x.preferTemplate &&
              (!this.options.minifySyntax || (level === Level.Lowest && (flags & (1 << ExprFlag.ExprResultIsUnused)) !== 0))
            ) {
              this.print<Bytes>(letters("`"));
              const flattenedX: Pinned<EString> = flattened.kind === FlattenedKind.Borrowed ? flattened.value : flattened.value;
              this.printStringCharactersEString(flattenedX, ch("`"));
              this.print<Bytes>(letters("`"));
              return;
            }
            const flattenedX: Pinned<EString> = flattened.kind === FlattenedKind.Borrowed ? flattened.value : flattened.value;
            this.printStringLiteralEString(flattenedX, true);
            return;
          }
          case AstExprDataKind.ETemplate: {
            const e = data.value;
            // Print from a thread-local shallow copy of the template
            // node. The fold below must NOT be persisted into the
            // shared AST: during bundling the same module's parts can
            // be printed concurrently into multiple chunks
            // (multi-entry, non-split builds), so writing the folded
            // template back through the arena pointer
            // would be a cross-thread data race. Re-prints recompute
            // the identical fold, so emitted output is unchanged.
            const tag2 = storeRefAsPtr<Pinned<Template>>(e)!.tag;
            const templateTag: Pinned<TemplateTag> | null = tag2 === null ? null : tag2.copy();
            const parts: Lasting<Pinned<TemplatePart>[]> = storeRefAsPtr<Pinned<Template>>(e)!.parts;
            const head = storeRefAsPtr<Pinned<Template>>(e)!.head;
            const templateContents: TemplateContents =
              head.kind === TemplateContentsKind.Cooked
                ? { kind: TemplateContentsKind.Cooked, value: head.value.shallowClone() }
                : { kind: TemplateContentsKind.Raw, value: head.value };
            let e2: Pinned<Template> = new Template(templateTag, parts, templateContents);
            if (e2.tag === null && (this.options.minifySyntax || this.wasLazyExport)) {
              // `TemplatePart` is structurally
              // `Copy` but `EString` doesn't derive it; field-wise copy.
              // Bump-allocated (printer arena) so the folded
              // template's parts outlive the inner block: the
              // thread-local `e` above keeps the parts slice alive
              // through the print loop at the end of this arm.
              const replaced = pinned(new Vec<Pinned<TemplatePart>>());
              const all: Lasting<Pinned<TemplatePart>[]> = e2.getParts();
              for (let i = 0; i < all.length; i++) {
                const part = pinned(partClone(all[i]));
                const data = part.value.data;
                let inlinedValue: Expr | null;
                if (data.kind === AstExprDataKind.ENameOfSymbol) {
                  inlinedValue = Expr.init(
                    pinned(EString.init(this.mangledPropName(data.value.value.ref_))),
                    part.value.loc,
                    ownIntoDataStore,
                  );
                } else if (data.kind === AstExprDataKind.EDot) {
                  // TODO: handle inlining of dot properties
                  inlinedValue = null;
                } else {
                  inlinedValue = null;
                }
                if (inlinedValue !== null) {
                  if (replaced.length === 0) {
                    const parts: Lasting<Pinned<TemplatePart>[]> = e2.getParts();
                    for (let i2 = 0; i2 < i; i2++) replaced.push(partClone(parts[i2]));
                  }
                  part.value = inlinedValue;
                  replaced.push(part);
                } else if (replaced.length !== 0) {
                  replaced.push(part);
                }
              }
              if (replaced.length !== 0) {
                // Build a
                // local `Template` (not a StoreRef alias) so `fold`'s
                // `mem::take(this.head)` doesn't clobber the AST node.
                // `replaced` is leaked into the bump arena, so the
                // parts slice stays valid past this block.
                const partsSlice: Lasting<Pinned<TemplatePart>[]> = replaced.all();
                const old = e2.tag as Pinned<TemplateTag> | null;
                const tag: Pinned<TemplateTag> | null = old === null ? null : old.copy();
                const head = e2.head;
                const templateContents: TemplateContents =
                  head.kind === TemplateContentsKind.Cooked
                    ? { kind: TemplateContentsKind.Cooked, value: head.value.shallowClone() }
                    : { kind: TemplateContentsKind.Raw, value: head.value };
                const copy_ = pinned(new Template(tag, partsSlice, templateContents));
                const data = copy_.fold(expr.loc).data;
                if (data.kind === AstExprDataKind.EString) {
                  const s = data.value;
                  this.print<u8>(ch('"'));
                  this.printStringCharactersUtf8(storeRefAsPtr<Pinned<EString>>(s)!.slice8(), ch('"'));
                  this.print<u8>(ch('"'));
                  return;
                }
                if (data.kind === AstExprDataKind.ETemplate) {
                  const t = data.value;
                  // Use the folded template for the print path
                  // below — assigned to the thread-local `e`,
                  // never written back into the shared AST node
                  // (see the comment at the top of this arm).
                  // Field values are arena/store-backed in both
                  // fold paths (the bail-out path aliases the
                  // stack `copy`, but its `parts`/`head` payloads
                  // are bump-allocated above), so copying the
                  // fields out is safe even though `t` itself may
                  // point at `copy`.
                  const tag = storeRefAsPtr<Pinned<Template>>(t)!.tag;
                  const templateTag: Pinned<TemplateTag> | null = tag === null ? null : tag.copy();
                  const parts: Lasting<Pinned<TemplatePart>[]> = storeRefAsPtr<Pinned<Template>>(t)!.parts;
                  const head = storeRefAsPtr<Pinned<Template>>(t)!.head;
                  const templateContents: TemplateContents =
                    head.kind === TemplateContentsKind.Cooked
                      ? { kind: TemplateContentsKind.Cooked, value: head.value.shallowClone() }
                      : { kind: TemplateContentsKind.Raw, value: head.value };
                  e2 = new Template(templateTag, parts, templateContents);
                }
              }
              // Convert no-substitution template literals into strings if it's smaller
              if (e2.getParts().length === 0) {
                this.addSourceMapping(expr.loc);
                this.printStringCharactersEString(templateContentsCooked(e2.head), ch("`"));
                return;
              }
            }
            const tag = e2.tag;
            if (tag !== null) {
              this.addSourceMapping(expr.loc);
              this.printCallee(tag.expr, exprFlagNone());
            } else {
              this.addSourceMapping(expr.loc);
            }
            this.print<Bytes>(letters("`"));
            const head2 = e2.head;
            if (head2.kind === TemplateContentsKind.Raw) {
              const raw = head2.value;
              this.printRawTemplateLiteral(raw);
            } else {
              const cooked = head2.value;
              if (cooked.isPresent()) {
                const cooked2: Flattened = cooked.flattened();
                const x: Pinned<EString> = cooked2.kind === FlattenedKind.Borrowed ? cooked2.value : cooked2.value;
                this.printStringCharactersEString(x, ch("`"));
              }
            }
            for (const part of e2.getParts()) {
              this.print(letters("${"));
              this.printExpr(part.value, Level.Lowest, exprFlagNone());
              this.print(letters("}"));
              const tail = part.tail;
              if (tail.kind === TemplateContentsKind.Raw) {
                const raw = tail.value;
                this.printRawTemplateLiteral(raw);
              } else {
                const cooked = tail.value;
                if (cooked.isPresent()) {
                  const local = cooked.flattened();
                  const x = local.kind === FlattenedKind.Borrowed ? local.value : local.value;
                  this.printStringCharactersEString(x, ch("`"));
                }
              }
            }
            this.print(letters("`"));
            return;
          }
          case AstExprDataKind.ERegExp: {
            const e = data.value;
            this.addSourceMapping(expr.loc);
            this.printRegExpLiteral(storeRefAsPtr<Pinned<ERegExp>>(e)!);
            return;
          }
          case AstExprDataKind.EBigInt: {
            const e = data.value;
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            // Always ASCII (validated by the TOML scanner); no escaping.
            this.print(storeRefAsPtr<Pinned<BigInt>>(e)!.value);
            this.print<u8>(ch("n"));
            return;
          }
          case AstExprDataKind.ENumber: {
            const e = data.value;
            this.addSourceMapping(expr.loc);
            this.printNumber(e, level);
            return;
          }
          case AstExprDataKind.EIdentifier: {
            const e = data.value;
            const name = this.nameForSymbol(e);
            // A for-of loop initializer must not start with the token "let" and
            // must not be the exact token sequence "async of" (e.g. the escaped
            // identifier in "for (\u0061sync of []) ;"), so wrap in parentheses.
            const isCalled = this.isDeferredRequire(e);
            const wrap =
              (this.writer.written() === this.forOfInitStart &&
                (isText(name, "let") || (isText(name, "async") && (flags & (1 << ExprFlag.IsFollowedByOf)) !== 0))) ||
              isCalled;
            if (wrap) this.print(letters("("));
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            this.printIdentifier(name);
            if (isCalled) this.print(letters("?.()"));
            if (wrap) {
              // A `var` can be read before its declaration.
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.EImportIdentifier: {
            const e = data.value;
            // Potentially use a property access instead of an identifier
            let didPrint: boolean = false;
            const ref_ = this.options.moduleType !== BundleEnumsFormat.InternalBakeDev ? this.renamer.symbols.follow(e) : e;
            const symbol = this.renamer.symbols.getConst(ref_)!;
            if (symbol.importItemStatus === ImportItemStatus.Missing) {
              this.printUndefined(expr.loc, level);
              didPrint = true;
            } else {
              const namespace = symbol.namespaceAlias;
              if (namespace !== null) {
                if (namespace.value.importRecordIndex < this.importRecords.length) {
                  const importRecord = this.importRecord(namespace.value.importRecordIndex);
                  if (namespace.value.wasOriginallyPropertyAccess) {
                    didPrint = true;
                    this.printSpaceBeforeIdentifier();
                    this.addSourceMapping(expr.loc);
                    this.printNamespaceAlias(importRecord, namespace.value);
                  } else if ((importRecord.flags & FLAGS_WAS_ORIGINALLY_REQUIRE) !== 0 && importRecord.path.isDisabled) {
                    this.addSourceMapping(expr.loc);
                    const other = FLAGS_HANDLES_IMPORT_ERRORS | FLAGS_WAS_UNRESOLVED;
                    if ((importRecord.flags & other) >>> 0 === other) {
                      this.printRequireError(importRecord.path.text);
                    } else {
                      this.printDisabledImport();
                    }
                    didPrint = true;
                  }
                }
                if (!didPrint) {
                  didPrint = true;
                  this.printSpaceBeforeIdentifier();
                  this.addSourceMapping(expr.loc);
                  this.printSymbol(namespace.value.namespaceRef);
                  const alias = namespace.value.alias;
                  if (isIdentifier(alias)) {
                    this.print(letters("."));
                    // TODO: addSourceMappingForName
                    this.printIdentifier(alias);
                  } else {
                    this.print(letters("["));
                    // TODO: addSourceMappingForName
                    this.printStringLiteralUtf8(alias, false);
                    this.print(letters("]"));
                  }
                }
              }
            }
            if (!didPrint) {
              this.printSpaceBeforeIdentifier();
              this.addSourceMapping(expr.loc);
              this.printSymbol(e);
              return;
            }
            return;
          }
          case AstExprDataKind.EAwait: {
            const e = data.value;
            const wrap = levelGte(level, Level.Prefix);
            if (wrap) this.print(letters("("));
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            this.print(letters("await"));
            this.printSpace();
            this.printExpr(storeRefAsPtr<Pinned<Await>>(e)!.value, levelSub(Level.Prefix, 1), exprFlagNone());
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.EYield: {
            const e = data.value;
            const wrap = levelGte(level, Level.Assign);
            if (wrap) this.print(letters("("));
            this.printSpaceBeforeIdentifier();
            this.addSourceMapping(expr.loc);
            this.print(letters("yield"));
            const val = storeRefAsPtr<Pinned<Yield>>(e)!.value;
            if (val !== null) {
              if (storeRefAsPtr<Pinned<Yield>>(e)!.isStar) this.print(letters("*"));
              this.printSpace();
              this.printExpr(val, Level.Yield, exprFlagNone());
            }
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.EUnary: {
            const e = data.value;
            const entry = tableGetPtrConst(TABLE, storeRefAsPtr<Pinned<Unary>>(e)!.op);
            const wrap = levelGte(level, entry.level);
            if (wrap) this.print(letters("("));
            if (!codeIsPrefix(storeRefAsPtr<Pinned<Unary>>(e)!.op))
              this.printExpr(storeRefAsPtr<Pinned<Unary>>(e)!.value, levelSub(Level.Postfix, 1), exprFlagNone());
            if (entry.isKeyword) {
              this.printSpaceBeforeIdentifier();
              this.addSourceMapping(expr.loc);
              this.print(entry.text);
              this.printSpace();
            } else {
              this.printSpaceBeforeOperator(storeRefAsPtr<Pinned<Unary>>(e)!.op);
              if (codeIsPrefix(storeRefAsPtr<Pinned<Unary>>(e)!.op)) this.addSourceMapping(expr.loc);
              this.print(entry.text);
              this.prevOp = storeRefAsPtr<Pinned<Unary>>(e)!.op;
              this.prevOpEnd = this.writer.written();
            }
            if (codeIsPrefix(storeRefAsPtr<Pinned<Unary>>(e)!.op)) {
              // Never turn "typeof (0, x)" into "typeof x" or "delete (0, x)" into "delete x"
              if (
                (storeRefAsPtr<Pinned<Unary>>(e)!.op === Code.UnTypeof &&
                  (storeRefAsPtr<Pinned<Unary>>(e)!.flags & UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER) !==
                    UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER &&
                  this.isUnboundIdentifier(storeRefAsPtr<Pinned<Unary>>(e)!.value)) ||
                (storeRefAsPtr<Pinned<Unary>>(e)!.op === Code.UnDelete &&
                  (storeRefAsPtr<Pinned<Unary>>(e)!.flags & UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS) !==
                    UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS &&
                  isIdentifierOrNumericConstantOrPropertyAccess(storeRefAsPtr<Pinned<Unary>>(e)!.value))
              ) {
                this.print(letters("(0,"));
                this.printSpace();
                this.printExpr(storeRefAsPtr<Pinned<Unary>>(e)!.value, levelSub(Level.Prefix, 1), exprFlagNone());
                this.print(letters(")"));
              } else {
                this.printExpr(storeRefAsPtr<Pinned<Unary>>(e)!.value, levelSub(Level.Prefix, 1), exprFlagNone());
              }
            }
            if (wrap) {
              this.print(letters(")"));
              return;
            }
            return;
          }
          case AstExprDataKind.EBinary: {
            const e = data.value;
            // The handling of binary expressions is convoluted because we're using
            // iteration on the heap instead of recursion on the call stack to avoid
            // stack overflow for deeply-nested ASTs.
            const v = pinned(
              new BinaryExpressionVisitor(
                e,
                level,
                flags,
                /* leftLevel */ Level.Lowest,
                /* leftFlags */ exprFlagNone(),
                /* entry */ tableGetPtrConst(TABLE, storeRefAsPtr<Pinned<Binary>>(e)!.op),
                /* wrap */ false,
                /* rightLevel */ Level.Lowest,
              ),
            );
            // Use a single stack to reduce allocation overhead
            const stackBottom = this.binaryExpressionStack.length;
            while (!!this.binaryCheckAndPrepare(v)) {
              const left = storeRefAsPtr<Pinned<Binary>>(v.e)!.left;
              const data = left.data;
              const leftBinary = data.kind === AstExprDataKind.EBinary ? data.value : null;
              // Stop iterating if iteration doesn't apply to the left node
              if (leftBinary === null) {
                this.printExpr(left, v.leftLevel, v.leftFlags);
                this.binaryVisitRightAndFinish(v);
                break;
              }
              // Only allocate heap memory on the stack for nested binary expressions
              // overwritten in checkAndPrepare
              const next = pinned(
                new BinaryExpressionVisitor(
                  /* e */ leftBinary,
                  v.leftLevel,
                  v.leftFlags,
                  /* leftLevel */ Level.Lowest,
                  /* leftFlags */ exprFlagNone(),
                  /* entry */ tableGetPtrConst(TABLE, storeRefAsPtr<Pinned<Binary>>(leftBinary)!.op),
                  /* wrap */ false,
                  /* rightLevel */ Level.Lowest,
                ),
              );
              this.binaryExpressionStack.push(v);
              v.become(next);
            }
            // Process all binary operations from the deepest-visited node back toward
            // our original top-level binary operation
            while (this.binaryExpressionStack.length > stackBottom) {
              const last = (this.binaryExpressionStack.length > 0 ? pinned(this.binaryExpressionStack.pop()) : null)!;
              this.binaryVisitRightAndFinish(last);
            }
            return;
          }
          case AstExprDataKind.EInlinedEnum: {
            const e = data.value;
            this.printExpr(storeRefAsPtr<Pinned<InlinedEnum>>(e)!.value, level, flags);
            if (!this.options.minifyWhitespace && !this.options.minifyIdentifiers) {
              this.print(letters(" /* "));
              this.print(storeRefAsPtr<Pinned<InlinedEnum>>(e)!.comment);
              this.print(letters(" */"));
              return;
            }
            return;
          }
          case AstExprDataKind.ENameOfSymbol: {
            const e = data.value;
            const name = this.mangledPropName(e.value.ref_);
            this.addSourceMappingForName(expr.loc, name, e.value.ref_);
            if (!this.options.minifyWhitespace && e.value.hasPropertyKeyComment) this.print(letters(" /* @__KEY__ */"));
            this.print<u8>(ch('"'));
            this.printStringCharactersUtf8(name, ch('"'));
            this.print<u8>(ch('"'));
            return;
          }
          case AstExprDataKind.EJsxElement:
          case AstExprDataKind.EPrivateIdentifier:
            return;
        }
        unreachable();
      }
      this.addSourceMapping(expr.loc);
      if (this.options.minifySyntax) {
        if (levelGte(level, Level.Prefix)) {
          this.print(e ? letters("(!0)") : letters("(!1)"));
          return;
        }
        this.print(e ? letters("!0") : letters("!1"));
        return;
      }
      this.printSpaceBeforeIdentifier();
      this.print(e ? letters("true") : letters("false"));
    }
  }

  printSpaceBeforeOperator(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, next: Code): void {
    if (this.prevOpEnd === this.writer.written()) {
      const prev = this.prevOp;
      // "+ + y" => "+ +y"
      // "+ ++ y" => "+ ++y"
      // "x + + y" => "x+ +y"
      // "x ++ + y" => "x+++y"
      // "x + ++ y" => "x+ ++y"
      // "-- >" => "-- >"
      // "< ! --" => "<! --"
      if (
        ((prev === Code.BinAdd || (prev as Code) === Code.UnPos) &&
          (next === Code.BinAdd || (next as Code) === Code.UnPos || (next as Code) === Code.UnPreInc)) ||
        ((prev === Code.BinSub || prev === Code.UnNeg) && (next === Code.BinSub || next === Code.UnNeg || next === Code.UnPreDec)) ||
        (prev === Code.UnPostDec && next === Code.BinGt) ||
        (prev === Code.UnNot && next === Code.UnPreDec && this.writer.written() > 1 && this.writer.writerTraitPrevPrevChar() === ch("<"))
      ) {
        this.print(letters(" "));
      }
    }
  }

  printDotThenSuffix(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    this.print(letters(")"));
  }

  printStringCharactersEString(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, str: Pinned<EString>, c: u8): void {
    if (!str.isUtf8()) {
      this.printStringCharactersUtf16(str.data, c);
      return;
    }
    this.printStringCharactersUtf8(str.slice8(), c);
  }

  printNamespaceAlias(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    importRecord: Pinned<ImportRecord>,
    namespace: NamespaceAlias,
  ): void {
    this.printSymbol(namespace.namespaceRef);
    // In the case of code like this:
    // module.exports = require("foo")
    // if "foo" is bundled
    // then we access it as the namespace symbol itself
    // that means the namespace alias is empty
    if (namespace.alias.length === 0) return;
    if (isIdentifier(namespace.alias)) {
      this.print(letters("."));
      this.printIdentifier(namespace.alias);
      return;
    }
    this.print(letters("["));
    this.printStringLiteralUtf8(namespace.alias, false);
    this.print(letters("]"));
  }

  /** The target of a call, or the tag of a template. */
  printCallee(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, callee: Expr, flags: u8): void {
    "use inline";
    const data = callee.data;
    if (data.kind === AstExprDataKind.ECommonjsExportIdentifier) {
      this.printCommonjsExportIdentifier(data.value, callee.loc, true);
      return;
    }
    this.printExpr(callee, Level.Postfix, flags);
  }

  /** `exports.name`: the binding `$name`, or a property for a call that reads `this`. */
  printCommonjsExportIdentifier(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    id: CommonJSExportIdentifier,
    loc: Loc,
    isCallTarget: boolean,
  ): void {
    this.printSpaceBeforeIdentifier();
    this.addSourceMapping(loc);
    const exports = this.options.commonjsNamedExports;
    if (exports === null) return;
    const all = exports.inner.getValues<Pinned<CommonJSNamedExport>, Vec<Pinned<CommonJSNamedExport>>, Pinned<CommonJSNamedExport>>();
    const idx = positionFrom(0, all.length, i => refEql(all[i].locRef.ref_, id));
    if (idx === null) return;
    const key = exports.inner.getKeys()[idx];
    const value = exports.inner.getValues<Pinned<CommonJSNamedExport>, Vec<Pinned<CommonJSNamedExport>>, Pinned<CommonJSNamedExport>>()[
      idx
    ];
    const binding = value.locRef.ref_;
    const needsDecl = value.needsDecl;
    const callNeedsThis =
      isCallTarget && isSomeAnd(this.renamer.symbols.getConst(id), symbol2 => symbol2.calledAsMethod() && !symbol2.callIgnoresThis());
    if (!(this.options.commonjsNamedExportsDeoptimized || needsDecl || callNeedsThis)) {
      this.printSymbol(binding);
      return;
    }
    if (
      this.options.commonjsModuleExportsAssignedDeoptimized &&
      commonJSExportIdentifierBase(id) === CommonJSExportIdentifierBase.ModuleDotExports &&
      refIsValid(this.options.commonjsModuleRef)
    ) {
      this.printSymbol(this.options.commonjsModuleRef);
      this.print(letters(".exports"));
    } else {
      this.printSymbol(this.options.commonjsNamedExportsRef);
    }
    if (isIdentifier(key)) {
      this.print(letters("."));
      this.print(key);
      return;
    }
    this.print(letters("["));
    this.printStringLiteralUtf8(key, false);
    this.print(letters("]"));
  }

  printRegExpLiteral(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, e: Pinned<ERegExp>): void {
    const n = this.writer.written();
    // Avoid forming a single-line comment
    if (n > 0 && this.writer.writerTraitPrevChar() === ch("/")) this.print<Bytes>(letters(" "));
    if (this.asciiOnly) {
      // Translate any non-ASCII to unicode escape sequences
      let asciiStart: usize = 0;
      let isAscii2: boolean = false;
      const iter = NewCodePointIterator.init(e.value);
      let cursor = Cursor.default();
      for (;;) {
        const ref = new Ref<Cursor>(cursor);
        const result = iter.next(ref);
        cursor = ref.value;
        if (!result) break;
        if (cursor.c >>> 0 >= 32 && cursor.c >>> 0 <= 126) {
          if (!isAscii2) {
            asciiStart = cursor.i;
            isAscii2 = true;
          }
        } else {
          if (isAscii2) {
            this.print(cut(e.value, asciiStart, cursor.i));
            isAscii2 = false;
          }
          const c = cursor.c >>> 0;
          if (c <= 0xffff) {
            this.print(bmpEscape(c));
          } else {
            this.print(surrogatePairEscape(c));
          }
        }
      }
      if (isAscii2) {
        // UTF8 sequence is fine
        this.print(cut(e.value, asciiStart));
      }
    } else {
      this.print(e.value);
    }
    // Need a space before the next identifier to avoid it turning into flags
    this.prevRegExpEnd = this.writer.written();
  }

  /**
   * Whether a number used as a non-computed property name must be printed as a
   * computed property instead, because `print_number` would render it as
   * something that is not a valid property name (e.g. "-1", "1/0", "1 / 0").
   */
  numberPropertyKeyMustBeComputed(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, value: number): boolean {
    "use inline";
    return (
      numberIsSignNegative(+value) ||
      (value === floatOf(0x7ff0000000000000n) && (this.options.minifySyntax || !this.options.hasRunSymbolRenamer))
    );
  }

  /**
   * Returns true if `key` must be printed as `[key]`. YAML and JSON5 keys can be any value.
   * A bare array or object key is a syntax error, and `minify_syntax` prints a boolean as `!0`.
   */
  propertyKeyMustBeComputed(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, key: Expr): boolean {
    const data = key.data;
    switch (data.kind) {
      case AstExprDataKind.ENumber:
        return this.numberPropertyKeyMustBeComputed(data.value);
      case AstExprDataKind.EBoolean:
      case AstExprDataKind.EBranchBoolean:
        return this.options.minifySyntax;
      case AstExprDataKind.EArray:
      case AstExprDataKind.EObject:
        return true;
      default:
        return false;
    }
  }

  /** `E::ObjectJSON` (JSON-only): always printed in JSON shape. */
  printObjectJson(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, e: ObjectJSON): void {
    if (!isSafeToRecurse(this.stackCheck)) {
      this.stackOverflowed = true;
      return;
    }
    this.print(letters("{"));
    const props = e.properties();
    if (props.length !== 0) {
      if (!e.isSingleLine) this.indent();
      for (let i = 0; i < props.length; i++) {
        const prop = props[i];
        if (i > 0) this.print(letters(","));
        if (e.isSingleLine) {
          if (i > 0 || !this.isJson2) {
            this.printSpace();
          }
        } else {
          this.printNewline();
          this.printIndent();
        }
        const key = pinned(EString.init(prop.key));
        this.printStringLiteralEString(key, false);
        this.print(letters(":"));
        this.printSpace();
        this.printJsonValue(prop.value);
      }
      if (e.isSingleLine) {
        if (!this.isJson2) {
          this.printSpace();
        }
      } else {
        this.unindent();
        this.printNewline();
        this.printIndent();
      }
    }
    this.print(letters("}"));
  }

  /** `E::ArrayJSON` (JSON-only). */
  printArrayJson(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, e: ArrayJSON): void {
    if (!isSafeToRecurse(this.stackCheck)) {
      this.stackOverflowed = true;
      return;
    }
    this.print(letters("["));
    const items = e.items();
    if (items.length !== 0) {
      if (!e.isSingleLine) this.indent();
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (i > 0) this.print(letters(","));
        if (e.isSingleLine) {
          if (i > 0) {
            this.printSpace();
          }
        } else {
          this.printNewline();
          this.printIndent();
        }
        this.printJsonValue(item);
      }
      if (!e.isSingleLine) {
        this.unindent();
        this.printNewline();
        this.printIndent();
      }
    }
    this.print(letters("]"));
  }

  printJsonValue(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, value: JsonValue): void {
    switch (value.kind) {
      case JsonValueKind.Null:
        this.print(letters("null"));
        return;
      case JsonValueKind.Boolean:
        if (value.value) {
          this.print(letters("true"));
          return;
        }
        if (!(value.value as boolean)) {
          this.print(letters("false"));
          return;
        }
        unreachable();
      case JsonValueKind.Number: {
        const n = value.value;
        this.printNumber(n, Level.Lowest);
        return;
      }
      case JsonValueKind.String: {
        const s = value.value;
        const s2 = pinned(EString.init(s));
        this.printStringLiteralEString(s2, false);
        return;
      }
      case JsonValueKind.Object: {
        const o = value.value;
        this.printObjectJson(storeRefGet2(o));
        return;
      }
      case JsonValueKind.Array: {
        const a = value.value;
        this.printArrayJson(storeRefGet2(a));
        return;
      }
    }
  }

  printProperty(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, itemIn: Pinned<AstGProperty>): void {
    const item = pinned(itemIn.copy());
    if (!this.isJson2) {
      if (item.kind === PropertyKind.Spread) {
        this.print(letters("..."));
        this.printExpr(item.value!, Level.Comma, exprFlagNone());
        return;
      }
      // Handle key syntax compression for cross-module constant inlining of enums
      if (this.options.minifySyntax && (item.flags & (1 << AstProperty.IsComputed)) !== 0) {
        const data = item.key!.data;
        if (data.kind === AstExprDataKind.EDot) {
          const dot = data.value;
          const value = this.tryToGetImportedEnumValue(storeRefAsPtr<Pinned<Dot>>(dot)!.target, storeRefAsPtr<Pinned<Dot>>(dot)!.name);
          if (value !== null) {
            if (value.kind === InlinedEnumValueDecodedKind.String) {
              const str = value.value;
              // Arena-owned `*const EString` (encoded non-null at NaN-box time);
              // wrap via the safe `From<NonNull>` ctor — printer only reads it.
              const sref = storeRefFrom(str!);
              const next: AstExprData = { kind: AstExprDataKind.EString, value: sref };
              const key = item.key;
              if (key === null) unreachable();
              item.key = key.withData(next);
              // Problematic key names must stay computed for correctness
              if (
                !storeRefAsPtr<Pinned<EString>>(sref)!.eqlComptime(letters("__proto__")) &&
                !storeRefAsPtr<Pinned<EString>>(sref)!.eqlComptime(letters("constructor")) &&
                !storeRefAsPtr<Pinned<EString>>(sref)!.eqlComptime(letters("prototype"))
              ) {
                const ref = new Ref<u8>(item.flags);
                ref.value = setFlag(ref.value, AstProperty.IsComputed, false);
                item.flags = ref.value;
              }
            } else {
              const num = value.value;
              const next: AstExprData = { kind: AstExprDataKind.ENumber, value: newNumber(num) };
              const key = item.key;
              if (key === null) unreachable();
              item.key = key.withData(next);
              const ref = new Ref<u8>(item.flags);
              ref.value = setFlag(ref.value, AstProperty.IsComputed, false);
              item.flags = ref.value;
            }
          }
        }
      }
      if ((item.flags & (1 << AstProperty.IsStatic)) !== 0) {
        this.print(letters("static"));
        this.printSpace();
      }
      switch (item.kind as PropertyKind) {
        case PropertyKind.Get:
          this.printSpaceBeforeIdentifier();
          this.print(letters("get"));
          this.printSpace();
          break;
        case PropertyKind.Set:
          this.printSpaceBeforeIdentifier();
          this.print(letters("set"));
          this.printSpace();
          break;
        case PropertyKind.AutoAccessor:
          this.printSpaceBeforeIdentifier();
          this.print(letters("accessor"));
          this.printSpace();
          break;
      }
      const val = item.value;
      if (val !== null) {
        const data = val.data;
        if (data.kind === AstExprDataKind.EFunction) {
          const func = data.value;
          if ((item.flags & (1 << AstProperty.IsMethod)) !== 0) {
            const function_ = storeRefAsPtr<Pinned<EFunction>>(func)!;
            if ((function_.func.flags & (1 << FlagsFunction.IsAsync)) !== 0) {
              this.printSpaceBeforeIdentifier();
              this.print(letters("async"));
            }
            const function2 = storeRefAsPtr<Pinned<EFunction>>(func)!;
            if ((function2.func.flags & (1 << FlagsFunction.IsGenerator)) !== 0) this.print(letters("*"));
            const function3 = storeRefAsPtr<Pinned<EFunction>>(func)!;
            if ((function3.func.flags & (1 << FlagsFunction.IsGenerator)) !== 0) {
              const function2 = storeRefAsPtr<Pinned<EFunction>>(func)!;
              if ((function2.func.flags & (1 << FlagsFunction.IsAsync)) !== 0) this.printSpace();
            }
          }
        }
        // If var is declared in a parent scope and var is then written via destructuring pattern, key is null
        if (item.key === null) {
          this.printExpr(val, Level.Comma, exprFlagNone());
          return;
        }
      }
    }
    const key = item.key!;
    // Automatically print keys that would cause a syntax error as computed properties
    if (!this.isJson2 && (item.flags & (1 << AstProperty.IsComputed)) === 0 && this.propertyKeyMustBeComputed(key)) {
      // "{ -1: 0 }" must be printed as "{ [-1]: 0 }"
      // "{ 1/0: 0 }" must be printed as "{ [1/0]: 0 }"
      // "{ {x: 1}: 0 }" must be printed as "{ [{x: 1}]: 0 }"
      const ref = new Ref<u8>(item.flags);
      ref.value = setFlag(ref.value, AstProperty.IsComputed, true);
      item.flags = ref.value;
    }
    if (!this.isJson2 && (item.flags & (1 << AstProperty.IsComputed)) !== 0) {
      this.print(letters("["));
      this.printExpr(key, Level.Comma, exprFlagNone());
      this.print(letters("]"));
      const val = item.value;
      if (val !== null) {
        const data = val.data;
        if (data.kind === AstExprDataKind.EFunction) {
          const func = data.value;
          if ((item.flags & (1 << AstProperty.IsMethod)) !== 0) {
            this.printFunc(storeRefAsPtr<Pinned<EFunction>>(func)!.func);
            return;
          }
        }
        this.print(letters(":"));
        this.printSpace();
        this.printExpr(val, Level.Comma, exprFlagNone());
      }
      const initial = item.initializer;
      if (initial !== null) this.printInitializer(initial);
      return;
    }
    const data = key.data;
    if (data.kind === AstExprDataKind.EPrivateIdentifier) {
      const priv_ = data.value;
      if (this.isJson2) unreachable();
      this.addSourceMapping(key.loc);
      this.printSymbol(priv_);
    } else if (data.kind === AstExprDataKind.EString) {
      const keyStr = data.value;
      const keyStr2 = storeRefAsPtr<Pinned<EString>>(keyStr)!.flattened();
      const x = keyStr2.kind === FlattenedKind.Borrowed ? keyStr2.value : keyStr2.value;
      if (x.isUtf8()) {
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(key.loc);
        let allowShorthand: boolean = true;
        let holds = !this.isJson2;
        if (holds) {
          const x = keyStr2.kind === FlattenedKind.Borrowed ? keyStr2.value : keyStr2.value;
          holds = isIdentifier(x.slice8());
        }
        if (holds) {
          const x = keyStr2.kind === FlattenedKind.Borrowed ? keyStr2.value : keyStr2.value;
          this.printIdentifier(x.slice8());
        } else {
          allowShorthand = false;
          const x = keyStr2.kind === FlattenedKind.Borrowed ? keyStr2.value : keyStr2.value;
          this.printStringLiteralEString(x, false);
        }
        // Use a shorthand property if the names are the same
        const val = item.value;
        if (val !== null) {
          const data = val.data;
          if (data.kind === AstExprDataKind.EIdentifier && !this.isDeferredRequire(data.value)) {
            const e = data.value;
            const x = keyStr2.kind === FlattenedKind.Borrowed ? keyStr2.value : keyStr2.value;
            const all = this.nameForSymbol(e);
            if (isSame(x.slice8(), all)) {
              const initial = item.initializer;
              if (initial !== null) this.printInitializer(initial);
              if (allowShorthand) return;
            }
          } else if (data.kind === AstExprDataKind.EImportIdentifier) {
            const e = data.value;
            const ref_ = this.renamer.symbols.follow(e);
            if (this.options.inputFilesForDevServer === null) {
              const symbol = this.renamer.symbols.getConst(ref_);
              if (symbol !== null) {
                if (symbol.namespaceAlias === null) {
                  const x = keyStr2.kind === FlattenedKind.Borrowed ? keyStr2.value : keyStr2.value;
                  const all = this.nameForSymbol(e);
                  if (isSame(x.slice8(), all)) {
                    const initial = item.initializer;
                    if (initial !== null) this.printInitializer(initial);
                    if (allowShorthand) return;
                  }
                }
              }
            }
          }
        }
      } else {
        let holds = !this.isJson2;
        if (holds) {
          const x = keyStr2.kind === FlattenedKind.Borrowed ? keyStr2.value : keyStr2.value;
          holds = this.canPrintIdentifierUtf16(slice16(x));
        }
        if (holds) {
          this.printSpaceBeforeIdentifier();
          this.addSourceMapping(key.loc);
          const x = keyStr2.kind === FlattenedKind.Borrowed ? keyStr2.value : keyStr2.value;
          if (this.printIdentifierUtf16(slice16(x)) instanceof ThrownJsPrinterErrorError) {
            unreachable();
          }
          // Use a shorthand property if the names are the same
          const val = item.value;
          if (val !== null) {
            const data = val.data;
            if (data.kind === AstExprDataKind.EIdentifier && !this.isDeferredRequire(data.value)) {
              const e = data.value;
              let holds: boolean = (item.flags & (1 << AstProperty.WasShorthand)) !== 0;
              if (!holds) {
                const x = keyStr2.kind === FlattenedKind.Borrowed ? keyStr2.value : keyStr2.value;
                holds = utf16EqlString(slice16(x), this.nameForSymbol(e));
              }
              if (holds) {
                const initial = item.initializer;
                if (initial !== null) this.printInitializer(initial);
                return;
              }
            } else if (data.kind === AstExprDataKind.EImportIdentifier) {
              const e = data.value;
              const ref_ = this.renamer.symbols.follow(e);
              const symbol = this.renamer.symbols.getConst(ref_);
              if (symbol !== null) {
                if (symbol.namespaceAlias === null) {
                  const x = keyStr2.kind === FlattenedKind.Borrowed ? keyStr2.value : keyStr2.value;
                  if (utf16EqlString(slice16(x), this.nameForSymbol(e))) {
                    const initial = item.initializer;
                    if (initial !== null) this.printInitializer(initial);
                    return;
                  }
                }
              }
            }
          }
        } else {
          this.addSourceMapping(key.loc);
          const str = keyStr2.kind === FlattenedKind.Borrowed ? keyStr2.value : keyStr2.value;
          const c = printerBestQuoteCharForEString(str, false, this.isJson2);
          this.print<u8>(c);
          const x = keyStr2.kind === FlattenedKind.Borrowed ? keyStr2.value : keyStr2.value;
          this.printStringCharactersUtf16(x.data, c);
          this.print<u8>(c);
        }
      }
    } else {
      if (this.isJson2) unreachable();
      this.printExpr(key, Level.Lowest, 0);
    }
    if (item.kind !== PropertyKind.Normal && item.kind !== PropertyKind.AutoAccessor) {
      if (this.isJson2) unreachable();
      const data = item.value!.data;
      if (data.kind === AstExprDataKind.EFunction) {
        const func = data.value;
        this.printFunc(storeRefAsPtr<Pinned<EFunction>>(func)!.func);
        return;
      }
    }
    const val = item.value;
    if (val !== null) {
      const data = val.data;
      if (data.kind === AstExprDataKind.EFunction) {
        const f = data.value;
        if ((item.flags & (1 << AstProperty.IsMethod)) !== 0) {
          this.printFunc(storeRefAsPtr<Pinned<EFunction>>(f)!.func);
          return;
        }
      }
      this.print(letters(":"));
      this.printSpace();
      this.printExpr(val, Level.Comma, 0);
    }
    const initial = item.initializer;
    if (initial !== null) {
      this.printInitializer(initial);
    }
  }

  printInitializer(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, initial: Expr): void {
    this.printSpace();
    this.print(letters("="));
    this.printSpace();
    this.printExpr(initial, Level.Comma, exprFlagNone());
  }

  printBinding(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, binding: Binding, tlm: boolean): void {
    if (!isSafeToRecurse(this.stackCheck)) {
      this.stackOverflowed = true;
      return;
    }
    const data = binding.data;
    switch (data.kind) {
      case BKind.BMissing:
        return;
      case BKind.BIdentifier: {
        const b = storeRefGet(data.value);
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(binding.loc);
        this.printSymbol(b.ref);
        if (this.asciiOnly && tlm) {
          // reshaped for borrowck — fetch name before borrowing module_info.
          const localName = this.nameForSymbol(b.ref);
          const mi = this.getModuleInfo();
          if (mi !== null) {
            const nameId = mi.str(localName);
            mi.addExportInfoLocal(nameId, nameId);
            return;
          }
          return;
        }
        return;
      }
      case BKind.BArray: {
        const b = storeRefGet(data.value);
        const items = sliceOf(b.items);
        this.print(letters("["));
        if (items.length !== 0) {
          if (!b.isSingleLine) this.indent();
          for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (i !== 0) {
              this.print(letters(","));
              if (b.isSingleLine) this.printSpace();
            }
            if (!b.isSingleLine) {
              this.printNewline();
              this.printIndent();
            }
            const isLast = i + 1 === items.length;
            if (b.hasSpread && isLast) this.print(letters("..."));
            this.printBinding(item.binding, tlm);
            this.maybePrintDefaultBindingValue(item);
            // Make sure there's a comma after trailing missing items
            if (isLast && item.binding.data.kind === BKind.BMissing) this.print(letters(","));
          }
          if (!b.isSingleLine) {
            this.unindent();
            this.printNewline();
            this.printIndent();
          }
        }
        this.print(letters("]"));
        return;
      }
      case BKind.BObject: {
        const b = storeRefGet(data.value);
        const properties = sliceOf(b.properties);
        // A local the linker bound to an export (`const { a } =
        // await import(…)`) is that export, so it is not declared.
        this.print(letters("{"));
        if (properties.length !== 0) {
          let hasDynamicImportItems = !this.options.hasDynamicImportItems;
          if (!hasDynamicImportItems) {
            const found = properties.some(item => {
              const holds =
                this.options.hasDynamicImportItems &&
                item.value.data.kind === BKind.BIdentifier &&
                this.renamer.symbols.getConst(storeRefGet(item.value.data.value).ref)?.isBoundImportItem() === true;
              return !holds;
            });
            hasDynamicImportItems = found;
          }
          if (hasDynamicImportItems) {
            if (!b.isSingleLine) this.indent();
            let printed: usize = 0;
            for (const property of properties) {
              const holds =
                this.options.hasDynamicImportItems &&
                property.value.data.kind === BKind.BIdentifier &&
                this.renamer.symbols.getConst(storeRefGet(property.value.data.value).ref)?.isBoundImportItem() === true;
              if (holds) continue;
              if (printed !== 0) this.print(letters(","));
              printed++;
              if (b.isSingleLine) {
                this.printSpace();
              } else {
                this.printNewline();
                this.printIndent();
              }
              if ((property.flags & (1 << AstProperty.IsSpread)) !== 0) {
                this.print(letters("..."));
              } else {
                const data = property.key.data;
                const keyMustBeComputed = data.kind === AstExprDataKind.ENumber && this.numberPropertyKeyMustBeComputed(data.value);
                // Automatically print numbers that would cause a syntax error as computed properties
                if ((property.flags & (1 << AstProperty.IsComputed)) !== 0 || keyMustBeComputed) {
                  this.print(letters("["));
                  this.printExpr(property.key, Level.Comma, exprFlagNone());
                  this.print(letters("]:"));
                  this.printSpace();
                  this.printBinding(property.value, tlm);
                  this.maybePrintDefaultBindingValue(property);
                  continue;
                }
                const propertyData = property.key.data;
                if (propertyData.kind === AstExprDataKind.EString) {
                  const str = propertyData.value;
                  const str2 = storeRefAsPtr<Pinned<EString>>(str)!.flattened();
                  this.addSourceMapping(property.key.loc);
                  const x = str2.kind === FlattenedKind.Borrowed ? str2.value : str2.value;
                  if (x.isUtf8()) {
                    this.printSpaceBeforeIdentifier();
                    const x2 = str2.kind === FlattenedKind.Borrowed ? str2.value : str2.value;
                    if (isIdentifier(x2.slice8())) {
                      const x = str2.kind === FlattenedKind.Borrowed ? str2.value : str2.value;
                      this.printIdentifier(x.slice8());
                      // Use a shorthand property if the names are the same
                      const data = property.value.data;
                      if (data.kind === BKind.BIdentifier) {
                        const id = storeRefGet(data.value);
                        const x = str2.kind === FlattenedKind.Borrowed ? str2.value : str2.value;
                        const all = this.nameForSymbol(id.ref);
                        if (isSame(x.slice8(), all)) {
                          if (this.asciiOnly && tlm) {
                            const mi = this.getModuleInfo();
                            if (mi !== null) {
                              const x = str2.kind === FlattenedKind.Borrowed ? str2.value : str2.value;
                              const nameId = mi.str(x.slice8());
                              mi.addExportInfoLocal(nameId, nameId);
                            }
                          }
                          this.maybePrintDefaultBindingValue(property);
                          continue;
                        }
                      }
                    } else {
                      const x = str2.kind === FlattenedKind.Borrowed ? str2.value : str2.value;
                      this.printStringLiteralUtf8(x.slice8(), false);
                    }
                  } else {
                    const x = str2.kind === FlattenedKind.Borrowed ? str2.value : str2.value;
                    if (this.canPrintIdentifierUtf16(slice16(x))) {
                      this.printSpaceBeforeIdentifier();
                      const x2 = str2.kind === FlattenedKind.Borrowed ? str2.value : str2.value;
                      if (this.printIdentifierUtf16(slice16(x2)) instanceof ThrownJsPrinterErrorError) {
                        unreachable();
                      }
                      // Use a shorthand property if the names are the same
                      const data = property.value.data;
                      if (data.kind === BKind.BIdentifier) {
                        const id = storeRefGet(data.value);
                        const x = str2.kind === FlattenedKind.Borrowed ? str2.value : str2.value;
                        if (utf16EqlString(slice16(x), this.nameForSymbol(id.ref))) {
                          if (this.asciiOnly && tlm) {
                            // reshaped for borrowck — bump access first.
                            const x = str2.kind === FlattenedKind.Borrowed ? str2.value : str2.value;
                            const str = handleOom(x.string());
                            const mi = this.getModuleInfo();
                            if (mi !== null) {
                              const nameId = mi.str(str);
                              mi.addExportInfoLocal(nameId, nameId);
                            }
                          }
                          this.maybePrintDefaultBindingValue(property);
                          continue;
                        }
                      }
                    } else {
                      this.printExpr(property.key, Level.Lowest, exprFlagNone());
                    }
                  }
                } else {
                  this.printExpr(property.key, Level.Lowest, exprFlagNone());
                }
                this.print(letters(":"));
                this.printSpace();
              }
              this.printBinding(property.value, tlm);
              this.maybePrintDefaultBindingValue(property);
            }
            if (!b.isSingleLine) {
              this.unindent();
              this.printNewline();
              this.printIndent();
            } else {
              this.printSpace();
            }
          }
        }
        this.print(letters("}"));
        return;
      }
    }
  }

  maybePrintDefaultBindingValue<P extends { hasDefaultValueDefaultValue(): Expr | null }>(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    property: P,
  ): void {
    const default_ = property.hasDefaultValueDefaultValue();
    if (default_ !== null) {
      this.printSpace();
      this.print(letters("="));
      this.printSpace();
      this.printExpr(default_, Level.Comma, exprFlagNone());
    }
  }

  printStmt(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, stmt: Stmt): true | ThrownJsPrinterErrorError {
    if (!isSafeToRecurse(this.stackCheck)) {
      this.stackOverflowed = true;
      return true;
    }
    const prevStmtTag = this.prevStmtTag;
    const newTag = dataTag(stmt.data);
    const other = stmt.data;
    switch (other.kind) {
      case AstStmtDataKind.SComment: {
        const s = other.value;
        this.printIndent();
        this.addSourceMapping(stmt.loc);
        this.printIndentedComment(s.value.text);
        break;
      }
      case AstStmtDataKind.SFunction: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        const name = storeRefAsPtr<Pinned<SFunction>>(s)!.func.name;
        if (name === null) {
          unreachable();
        }
        const nameRef = name.ref_;
        const function_ = storeRefAsPtr<Pinned<SFunction>>(s)!;
        if ((function_.func.flags & (1 << FlagsFunction.IsExport)) !== 0) this.print(letters("export "));
        this.addSourceMapping(stmt.loc);
        const function2 = storeRefAsPtr<Pinned<SFunction>>(s)!;
        if ((function2.func.flags & (1 << FlagsFunction.IsAsync)) !== 0) this.print(letters("async "));
        this.print(letters("function"));
        const function3 = storeRefAsPtr<Pinned<SFunction>>(s)!;
        if ((function3.func.flags & (1 << FlagsFunction.IsGenerator)) !== 0) {
          this.print(letters("*"));
          this.printSpace();
        } else {
          this.printSpaceBeforeIdentifier();
        }
        this.addSourceMapping(name.loc);
        const localName = this.nameForSymbol(nameRef);
        this.printIdentifier(localName);
        this.printFunc(storeRefAsPtr<Pinned<SFunction>>(s)!.func);
        if (this.asciiOnly) {
          const function2 = storeRefAsPtr<Pinned<SFunction>>(s)!;
          if ((function2.func.flags & (1 << FlagsFunction.IsExport)) !== 0) {
            const mi = this.getModuleInfo();
            if (mi !== null) {
              const nameId = mi.str(localName);
              mi.addExportInfoLocal(nameId, nameId);
            }
          }
        }
        this.printNewline();
        break;
      }
      case AstStmtDataKind.SClass: {
        const s = other.value;
        if (prevStmtTag !== AstStmtTag.SEmpty) this.printNewline();
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        const nameRef = storeRefAsPtr<Pinned<AstSClass>>(s)!.class_.className!.ref_;
        if (storeRefAsPtr<Pinned<AstSClass>>(s)!.isExport) this.print(letters("export "));
        this.addSourceMapping(stmt.loc);
        this.print(letters("class "));
        this.addSourceMapping(storeRefAsPtr<Pinned<AstSClass>>(s)!.class_.className!.loc);
        const nameStr = this.nameForSymbol(nameRef);
        this.printIdentifier(nameStr);
        this.printClass(storeRefAsPtr<Pinned<AstSClass>>(s)!.class_);
        if (this.asciiOnly && storeRefAsPtr<Pinned<AstSClass>>(s)!.isExport) {
          const mi = this.getModuleInfo();
          if (mi !== null) {
            const nameId = mi.str(nameStr);
            mi.addExportInfoLocal(nameId, nameId);
          }
        }
        this.printNewline();
        break;
      }
      case AstStmtDataKind.SEmpty:
        if (prevStmtTag === AstStmtTag.SEmpty && this.options.indent.count === 0) {
          this.prevStmtTag = newTag;
          return true;
        }
        this.printIndent();
        this.addSourceMapping(stmt.loc);
        this.print(letters(";"));
        this.printNewline();
        break;
      case AstStmtDataKind.SExportDefault: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        if (storeRefAsPtr<Pinned<ExportDefault>>(s)!.value.kind === StmtOrExprKind.Expr) this.addSourceMapping(stmt.loc);
        this.print(letters("export default "));
        const x = storeRefAsPtr<Pinned<ExportDefault>>(s)!.value;
        if (x.kind === StmtOrExprKind.Expr) {
          const expr = x.value;
          this.exportDefaultStart = this.writer.written();
          this.printExpr(expr, Level.Comma, exprFlagNone());
          this.printSemicolonAfterStatement();
          if (this.asciiOnly) {
            const mi = this.getModuleInfo();
            if (mi !== null) {
              const defaultId = mi.str(letters("default"));
              mi.addExportInfoLocal(defaultId, STRING_ID_STAR_DEFAULT);
            }
          }
          this.prevStmtTag = newTag;
          return true;
        }
        const s2 = x.value;
        this.addSourceMapping(s2.loc);
        const data = s2.data;
        if (data.kind === AstStmtDataKind.SFunction) {
          const func = data.value;
          this.printSpaceBeforeIdentifier();
          const function_ = storeRefAsPtr<Pinned<SFunction>>(func)!;
          if ((function_.func.flags & (1 << FlagsFunction.IsAsync)) !== 0) this.print(letters("async "));
          this.print(letters("function"));
          const function2 = storeRefAsPtr<Pinned<SFunction>>(func)!;
          if ((function2.func.flags & (1 << FlagsFunction.IsGenerator)) !== 0) {
            this.print(letters("*"));
            this.printSpace();
          } else {
            this.maybePrintSpace();
          }
          const name = storeRefAsPtr<Pinned<SFunction>>(func)!.func.name;
          const funcName = name !== null ? this.nameForSymbol(name.ref_) : null;
          if (funcName !== null) this.printIdentifier(funcName);
          this.printFunc(storeRefAsPtr<Pinned<SFunction>>(func)!.func);
          if (this.asciiOnly) {
            const mi = this.getModuleInfo();
            if (mi !== null) {
              const localName = funcName !== null ? mi.str(funcName) : STRING_ID_STAR_DEFAULT;
              const defaultId = mi.str(letters("default"));
              mi.addExportInfoLocal(defaultId, localName);
            }
          }
          this.printNewline();
        } else if (data.kind === AstStmtDataKind.SClass) {
          const class_ = data.value;
          this.printSpaceBeforeIdentifier();
          const className = storeRefAsPtr<Pinned<AstSClass>>(class_)!.class_.className;
          const className2 = className !== null ? this.nameForSymbol(className.ref_) : null;
          const name = storeRefAsPtr<Pinned<AstSClass>>(class_)!.class_.className;
          if (name !== null) {
            this.print(letters("class "));
            const n = this.nameForSymbol(name.ref_);
            this.printIdentifier(n);
          } else {
            this.print(letters("class"));
          }
          this.printClass(storeRefAsPtr<Pinned<AstSClass>>(class_)!.class_);
          if (this.asciiOnly) {
            const mi = this.getModuleInfo();
            if (mi !== null) {
              const localName = className2 !== null ? mi.str(className2) : STRING_ID_STAR_DEFAULT;
              const defaultId = mi.str(letters("default"));
              mi.addExportInfoLocal(defaultId, localName);
            }
          }
          this.printNewline();
        } else {
          unreachable();
        }
        break;
      }
      case AstStmtDataKind.SExportStar: {
        const s = other.value;
        if (!tagIsExportLike(prevStmtTag)) this.printNewline();
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        if (storeRefAsPtr<Pinned<ExportStar>>(s)!.alias !== null) {
          this.printWhitespacer(new Whitespacer(letters("export * as "), letters("export* as ")));
        } else {
          this.printWhitespacer(new Whitespacer(PRINT_STMT_NORMAL, PRINT_STMT_MINIFY));
        }
        const alias = storeRefAsPtr<Pinned<ExportStar>>(s)!.alias;
        if (alias !== null) {
          this.printClauseAlias(alias.originalName);
          this.print(letters(" "));
          this.printWhitespacer(new Whitespacer(PRINT_STMT_NORMAL_1, PRINT_STMT_MINIFY_1));
        }
        const importRecord = this.importRecord(storeRefAsPtr<Pinned<ExportStar>>(s)!.importRecordIndex);
        this.printImportRecordPath(importRecord);
        this.printSemicolonAfterStatement();
        if (this.asciiOnly) {
          const mi = this.getModuleInfo();
          if (mi !== null) {
            const irpId = mi.str(importRecord.path.text);
            mi.requestModule(irpId, FETCH_PARAMETERS_None);
            const alias = storeRefAsPtr<Pinned<ExportStar>>(s)!.alias;
            if (alias !== null) {
              const aliasId = mi.str(alias.originalName);
              mi.addExportInfoNamespace(aliasId, irpId, FETCH_PARAMETERS_None);
            } else {
              mi.addExportInfoStar(irpId, FETCH_PARAMETERS_None);
            }
          }
        }
        break;
      }
      case AstStmtDataKind.SExportClause: {
        const s = other.value;
        if (!tagIsExportLike(prevStmtTag)) this.printNewline();
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.print(letters("export"));
        this.printSpace();
        if (sliceOf(storeRefAsPtr<Pinned<ExportClause>>(s)!.items).length === 0) {
          this.print(letters("{}"));
          this.printSemicolonAfterStatement();
          this.prevStmtTag = newTag;
          return true;
        }
        const array = pinned(vecOf(sliceOf(storeRefAsPtr<Pinned<ExportClause>>(s)!.items).slice()));
        let i: usize = 0;
        while (i < array.length) {
          const item = array.room[i];
          if (item.originalName.length !== 0) {
            const symbol = this.renamer.symbols.getConst(item.name.ref_);
            if (symbol !== null) {
              const namespace = symbol.namespaceAlias;
              if (namespace !== null) {
                if (namespace.value.wasOriginallyPropertyAccess) {
                  const importRecord = this.importRecord(namespace.value.importRecordIndex);
                  this.print(letters("var "));
                  this.printSymbol(item.name.ref_);
                  this.printEquals();
                  this.printNamespaceAlias(importRecord, namespace.value);
                  this.printSemicolonAfterStatement();
                  array.swapRemove(i);
                  if (i < array.length) {
                    this.printIndent();
                    this.printSpaceBeforeIdentifier();
                    this.print(letters("export"));
                    this.printSpace();
                  }
                  continue;
                }
              }
            }
          }
          i++;
        }
        if (array.length === 0) {
          this.prevStmtTag = newTag;
          return true;
        }
        this.print(letters("{"));
        if (!storeRefAsPtr<Pinned<ExportClause>>(s)!.isSingleLine) {
          this.indent();
        } else {
          this.printSpace();
        }
        const clauseItems = array.all();
        for (let i2 = 0; i2 < clauseItems.length; i2++) {
          const clauseItem = clauseItems[i2];
          if (i2 !== 0) {
            this.print(letters(","));
            if (storeRefAsPtr<Pinned<ExportClause>>(s)!.isSingleLine) this.printSpace();
          }
          if (!storeRefAsPtr<Pinned<ExportClause>>(s)!.isSingleLine) {
            this.printNewline();
            this.printIndent();
          }
          const name = this.nameForSymbol(clauseItem.name.ref_);
          this.printExportClauseItem(clauseItem);
          if (this.asciiOnly) {
            const mi = this.getModuleInfo();
            if (mi !== null) {
              const aliasId = mi.str(clauseItem.alias);
              const nameId = mi.str(name);
              mi.addExportInfoLocal(aliasId, nameId);
            }
          }
        }
        if (!storeRefAsPtr<Pinned<ExportClause>>(s)!.isSingleLine) {
          this.unindent();
          this.printNewline();
          this.printIndent();
        } else {
          this.printSpace();
        }
        this.print(letters("}"));
        this.printSemicolonAfterStatement();
        break;
      }
      case AstStmtDataKind.SExportFrom: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        const importRecord = this.importRecord(storeRefAsPtr<Pinned<ExportFrom>>(s)!.importRecordIndex);
        this.printWhitespacer(new Whitespacer(PRINT_STMT_NORMAL_2, PRINT_STMT_MINIFY_2));
        if (!storeRefAsPtr<Pinned<ExportFrom>>(s)!.isSingleLine) {
          this.indent();
        } else {
          this.printSpace();
        }
        const all = sliceOf(storeRefAsPtr<Pinned<ExportFrom>>(s)!.items);
        for (let i = 0; i < all.length; i++) {
          const item = all[i];
          if (i !== 0) {
            this.print(letters(","));
            if (storeRefAsPtr<Pinned<ExportFrom>>(s)!.isSingleLine) this.printSpace();
          }
          if (!storeRefAsPtr<Pinned<ExportFrom>>(s)!.isSingleLine) {
            this.printNewline();
            this.printIndent();
          }
          this.printExportFromClauseItem(item);
        }
        if (!storeRefAsPtr<Pinned<ExportFrom>>(s)!.isSingleLine) {
          this.unindent();
          this.printNewline();
          this.printIndent();
        } else {
          this.printSpace();
        }
        this.printWhitespacer(new Whitespacer(PRINT_STMT_NORMAL_3, PRINT_STMT_MINIFY_3));
        this.printImportRecordPath(importRecord);
        this.printSemicolonAfterStatement();
        if (this.asciiOnly && this.moduleInfo !== null) {
          const mi = this.getModuleInfo()!;
          const id = mi.str(importRecord.path.text);
          mi.requestModule(id, FETCH_PARAMETERS_None);
          for (const item of sliceOf(storeRefAsPtr<Pinned<ExportFrom>>(s)!.items)) {
            const name = this.nameForSymbol(item.name.ref_);
            const mi2 = this.getModuleInfo()!;
            const aliasId = mi2.str(item.alias);
            const nameId = mi2.str(name);
            mi2.addExportInfoIndirect(aliasId, nameId, id, FETCH_PARAMETERS_None);
          }
        }
        break;
      }
      case AstStmtDataKind.SLocal: {
        const s = other.value;
        const decls = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(s)!.decls);
        let runStart: usize = 0;
        if (this.options.hasDynamicImportItems && !storeRefAsPtr<Pinned<Local>>(s)!.isExport) {
          for (let i = 0; i < decls.length; i++) {
            const decl = decls[i];
            if (!this.bindsOnlyBoundImports(decl)) continue;
            if (runStart < i) this.printLocalStmt(stmt.loc, false, storeRefAsPtr<Pinned<Local>>(s)!.kind, subarray(decls, runStart, i));
            runStart = i + 1;
            const value = decl.value;
            if (value !== null) this.printUnusedLoad(stmt.loc, value);
          }
        }
        if (runStart === 0 || runStart < decls.length)
          this.printLocalStmt(
            stmt.loc,
            storeRefAsPtr<Pinned<Local>>(s)!.isExport,
            storeRefAsPtr<Pinned<Local>>(s)!.kind,
            subarray(decls, runStart),
          );
        break;
      }
      case AstStmtDataKind.SIf: {
        const s = other.value;
        this.printIndent();
        this.printIf(storeRefAsPtr<Pinned<AstSIf>>(s)!, stmt.loc);
        break;
      }
      case AstStmtDataKind.SDoWhile: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.print(letters("do"));
        const data = storeRefAsPtr<Pinned<DoWhile>>(s)!.body.data;
        if (data.kind === AstStmtDataKind.SBlock) {
          const block = data.value;
          this.printSpace();
          this.printBlock(
            storeRefAsPtr<Pinned<DoWhile>>(s)!.body.loc,
            sliceOf(storeRefAsPtr<Pinned<Block>>(block)!.stmts),
            storeRefAsPtr<Pinned<Block>>(block)!.closeBraceLoc,
          );
          this.printSpace();
        } else {
          this.printNewline();
          this.indent();
          if (this.printStmt(storeRefAsPtr<Pinned<DoWhile>>(s)!.body) instanceof ThrownJsPrinterErrorError) {
            unreachable();
          }
          this.printSemicolonIfNeeded();
          this.unindent();
          this.printIndent();
        }
        this.print(letters("while"));
        this.printSpace();
        this.print(letters("("));
        this.printExpr(storeRefAsPtr<Pinned<DoWhile>>(s)!.test, Level.Lowest, exprFlagNone());
        this.print(letters(")"));
        this.printSemicolonAfterStatement();
        break;
      }
      case AstStmtDataKind.SForIn: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.print(letters("for"));
        this.printSpace();
        this.print(letters("("));
        this.printForLoopInit(storeRefAsPtr<Pinned<ForIn>>(s)!.init, exprFlagNone());
        this.printSpace();
        this.printSpaceBeforeIdentifier();
        this.print(letters("in"));
        this.printSpace();
        this.printExpr(storeRefAsPtr<Pinned<ForIn>>(s)!.value, Level.Lowest, exprFlagNone());
        this.print(letters(")"));
        this.printBody(storeRefAsPtr<Pinned<ForIn>>(s)!.body);
        break;
      }
      case AstStmtDataKind.SForOf: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.print(letters("for"));
        if (storeRefAsPtr<Pinned<ForOf>>(s)!.isAwait) this.print(letters(" await"));
        this.printSpace();
        this.print(letters("("));
        this.forOfInitStart = this.writer.written();
        this.printForLoopInit(storeRefAsPtr<Pinned<ForOf>>(s)!.init, exprFlagIsFollowedByOf());
        this.printSpace();
        this.printSpaceBeforeIdentifier();
        this.print(letters("of"));
        this.printSpace();
        this.printExpr(storeRefAsPtr<Pinned<ForOf>>(s)!.value, Level.Comma, exprFlagNone());
        this.print(letters(")"));
        this.printBody(storeRefAsPtr<Pinned<ForOf>>(s)!.body);
        break;
      }
      case AstStmtDataKind.SWhile: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.print(letters("while"));
        this.printSpace();
        this.print(letters("("));
        this.printExpr(storeRefAsPtr<Pinned<While>>(s)!.test, Level.Lowest, exprFlagNone());
        this.print(letters(")"));
        this.printBody(storeRefAsPtr<Pinned<While>>(s)!.body);
        break;
      }
      case AstStmtDataKind.SWith: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.print(letters("with"));
        this.printSpace();
        this.print(letters("("));
        this.printExpr(storeRefAsPtr<Pinned<With>>(s)!.value, Level.Lowest, exprFlagNone());
        this.print(letters(")"));
        this.printBody(storeRefAsPtr<Pinned<With>>(s)!.body);
        break;
      }
      case AstStmtDataKind.SLabel: {
        const s = other.value;
        if (!this.options.minifyWhitespace && this.options.indent.count > 0) this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.printSymbol(storeRefAsPtr<Pinned<Label>>(s)!.name.ref_);
        this.print(letters(":"));
        this.printBody(storeRefAsPtr<Pinned<Label>>(s)!.stmt);
        break;
      }
      case AstStmtDataKind.STry: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.print(letters("try"));
        this.printSpace();
        this.printBlock(storeRefAsPtr<Pinned<Try>>(s)!.bodyLoc, sliceOf(storeRefAsPtr<Pinned<Try>>(s)!.body), null);
        const catch_ = storeRefAsPtr<Pinned<Try>>(s)!.catch_;
        if (catch_ !== null) {
          this.printSpace();
          this.addSourceMapping(catch_.loc);
          this.print(letters("catch"));
          const binding = catch_.binding;
          if (binding !== null) {
            this.printSpace();
            this.print(letters("("));
            this.printBinding(binding, false);
            this.print(letters(")"));
          }
          this.printSpace();
          this.printBlock(catch_.bodyLoc, sliceOf(catch_.body), null);
        }
        const finally_ = storeRefAsPtr<Pinned<Try>>(s)!.finally_;
        if (finally_ !== null) {
          this.printSpace();
          this.addSourceMapping(finally_.loc);
          this.print(letters("finally"));
          this.printSpace();
          this.printBlock(finally_.bodyLoc, sliceOf(finally_.stmts), null);
        }
        this.printNewline();
        break;
      }
      case AstStmtDataKind.SFor: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.print(letters("for"));
        this.printSpace();
        this.print(letters("("));
        const init_ = storeRefAsPtr<Pinned<For>>(s)!.init;
        if (init_ !== null) this.printForLoopInit(init_, exprFlagNone());
        this.print(letters(";"));
        const test = storeRefAsPtr<Pinned<For>>(s)!.test;
        if (test !== null) this.printExpr(test, Level.Lowest, exprFlagNone());
        this.print(letters(";"));
        this.printSpace();
        const update = storeRefAsPtr<Pinned<For>>(s)!.update;
        if (update !== null) this.printExpr(update, Level.Lowest, exprFlagNone());
        this.print(letters(")"));
        this.printBody(storeRefAsPtr<Pinned<For>>(s)!.body);
        break;
      }
      case AstStmtDataKind.SSwitch: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.print(letters("switch"));
        this.printSpace();
        this.print(letters("("));
        this.printExpr(storeRefAsPtr<Pinned<Switch>>(s)!.test, Level.Lowest, exprFlagNone());
        this.print(letters(")"));
        this.printSpace();
        this.print(letters("{"));
        this.printNewline();
        this.indent();
        for (const c of sliceOf(storeRefAsPtr<Pinned<Switch>>(s)!.cases)) {
          this.printSemicolonIfNeeded();
          this.printIndent();
          this.addSourceMapping(c.loc);
          const val = c.value;
          if (val !== null) {
            this.print(letters("case"));
            this.printSpace();
            this.printExpr(val, Level.LogicalAnd, exprFlagNone());
          } else {
            this.print(letters("default"));
          }
          this.print(letters(":"));
          const cBody = sliceOf(c.body);
          if (cBody.length === 1) {
            const data = cBody[0].data;
            if (data.kind === AstStmtDataKind.SBlock) {
              const block = data.value;
              this.printSpace();
              this.printBlock(
                cBody[0].loc,
                sliceOf(storeRefAsPtr<Pinned<Block>>(block)!.stmts),
                storeRefAsPtr<Pinned<Block>>(block)!.closeBraceLoc,
              );
              this.printNewline();
              continue;
            }
          }
          this.printNewline();
          this.indent();
          for (const st of cBody) {
            this.printSemicolonIfNeeded();
            if (this.printStmt(st) instanceof ThrownJsPrinterErrorError) {
              unreachable();
            }
          }
          this.unindent();
        }
        this.unindent();
        this.printIndent();
        this.print(letters("}"));
        this.printNewline();
        this.needsSemicolon = false;
        break;
      }
      case AstStmtDataKind.SImport: {
        const s = other.value;
        const record = this.importRecord(storeRefAsPtr<Pinned<AstSImport>>(s)!.importRecordIndex);
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        if (this.asciiOnly) {
          if (record.tag === AstImportRecordTag.Bun) {
            this.printGlobalBunImportStatement(storeRefAsPtr<Pinned<AstSImport>>(s)!);
            this.prevStmtTag = newTag;
            return true;
          }
        }
        if (record.path.isDisabled) {
          if ((record.flags & FLAGS_CONTAINS_IMPORT_STAR) !== 0) {
            this.print(letters("var "));
            this.printSymbol(storeRefAsPtr<Pinned<AstSImport>>(s)!.namespaceRef);
            this.printEquals();
            this.printDisabledImport();
            this.printSemicolonAfterStatement();
          }
          if (
            sliceOf(storeRefAsPtr<Pinned<AstSImport>>(s)!.items).length !== 0 ||
            storeRefAsPtr<Pinned<AstSImport>>(s)!.defaultName !== null
          ) {
            this.printIndent();
            this.printSpaceBeforeIdentifier();
            this.printWhitespacer(new Whitespacer(NORMAL_VAR_TEXT, MINIFY_4));
            const defaultName = storeRefAsPtr<Pinned<AstSImport>>(s)!.defaultName;
            if (defaultName !== null) {
              this.printSpace();
              this.print(letters("default:"));
              this.printSpace();
              this.printSymbol(defaultName.ref_);
              if (sliceOf(storeRefAsPtr<Pinned<AstSImport>>(s)!.items).length !== 0) {
                this.printSpace();
                this.print(letters(","));
                this.printSpace();
                const all = sliceOf(storeRefAsPtr<Pinned<AstSImport>>(s)!.items);
                for (let i = 0; i < all.length; i++) {
                  this.printClauseItemAs(all[i], ClauseItemAs.Var);
                  if (i < sliceOf(storeRefAsPtr<Pinned<AstSImport>>(s)!.items).length - 1) {
                    this.print(letters(","));
                    this.printSpace();
                  }
                }
              }
            } else {
              const all = sliceOf(storeRefAsPtr<Pinned<AstSImport>>(s)!.items);
              for (let i = 0; i < all.length; i++) {
                this.printClauseItemAs(all[i], ClauseItemAs.Var);
                if (i < sliceOf(storeRefAsPtr<Pinned<AstSImport>>(s)!.items).length - 1) {
                  this.print(letters(","));
                  this.printSpace();
                }
              }
            }
            this.print(letters("}"));
            this.printEquals();
            if ((record.flags & FLAGS_CONTAINS_IMPORT_STAR) !== 0) {
              this.printSymbol(storeRefAsPtr<Pinned<AstSImport>>(s)!.namespaceRef);
              this.printSemicolonAfterStatement();
            } else {
              this.printDisabledImport();
              this.printSemicolonAfterStatement();
            }
          }
          this.prevStmtTag = newTag;
          return true;
        }
        if ((record.flags & FLAGS_HANDLES_IMPORT_ERRORS) !== 0 && record.path.isDisabled && importKindIsCommonJs(record.kind)) {
          this.prevStmtTag = newTag;
          return true;
        }
        this.print<Bytes>(letters("import"));
        const phaseDefer = (record.flags & FLAGS_PHASE_DEFER) !== 0 && (record.flags & FLAGS_CONTAINS_IMPORT_STAR) !== 0;
        if (phaseDefer) this.print(letters(" defer"));
        let itemCount: usize = 0;
        const name = storeRefAsPtr<Pinned<AstSImport>>(s)!.defaultName;
        if (name !== null) {
          this.print(letters(" "));
          this.printSymbol(name.ref_);
          itemCount++;
        }
        if (sliceOf(storeRefAsPtr<Pinned<AstSImport>>(s)!.items).length !== 0) {
          if (itemCount > 0) this.print(letters(","));
          this.printSpace();
          this.print(letters("{"));
          if (!storeRefAsPtr<Pinned<AstSImport>>(s)!.isSingleLine) {
            this.indent();
          } else {
            this.printSpace();
          }
          const all = sliceOf(storeRefAsPtr<Pinned<AstSImport>>(s)!.items);
          for (let i = 0; i < all.length; i++) {
            const item = all[i];
            if (i !== 0) {
              this.print(letters(","));
              if (storeRefAsPtr<Pinned<AstSImport>>(s)!.isSingleLine) this.printSpace();
            }
            if (!storeRefAsPtr<Pinned<AstSImport>>(s)!.isSingleLine) {
              this.printNewline();
              this.printIndent();
            }
            this.printClauseItem(item);
          }
          if (!storeRefAsPtr<Pinned<AstSImport>>(s)!.isSingleLine) {
            this.unindent();
            this.printNewline();
            this.printIndent();
          } else {
            this.printSpace();
          }
          this.print(letters("}"));
          itemCount++;
        }
        if ((record.flags & FLAGS_CONTAINS_IMPORT_STAR) !== 0) {
          if (itemCount > 0) this.print(letters(","));
          this.printSpace();
          this.printWhitespacer(new Whitespacer(NORMAL_AS_TEXT, MINIFY_5));
          this.print(letters(" "));
          this.printSymbol(storeRefAsPtr<Pinned<AstSImport>>(s)!.namespaceRef);
          itemCount++;
        }
        if (itemCount > 0) {
          if (
            !this.options.minifyWhitespace ||
            (record.flags & FLAGS_CONTAINS_IMPORT_STAR) !== 0 ||
            sliceOf(storeRefAsPtr<Pinned<AstSImport>>(s)!.items).length === 0
          )
            this.print(letters(" "));
          this.printWhitespacer(new Whitespacer(NORMAL_FROM_TEXT, MINIFY_6));
        }
        this.printImportRecordPath(record);
        if (this.asciiOnly) {
          const loader = record.loader;
          if (loader !== null) {
            switch (loader) {
              case Loader.Jsx:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_JSX, MINIFY_7));
                break;
              case Loader.Js:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_JS, MINIFY_8));
                break;
              case Loader.Ts:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_TS, MINIFY_9));
                break;
              case Loader.Tsx:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_TSX, MINIFY_10));
                break;
              case Loader.Css:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_CSS, MINIFY_11));
                break;
              case Loader.File:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_FILE, MINIFY_12));
                break;
              case Loader.Json:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_JSON, MINIFY_13));
                break;
              case Loader.Jsonc:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_JSONC, MINIFY_14));
                break;
              case Loader.Toml:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_TOML, MINIFY_15));
                break;
              case Loader.Yaml:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_YAML, MINIFY_16));
                break;
              case Loader.Json5:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_JSON5, MINIFY_17));
                break;
              case Loader.Xml:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_XML, MINIFY_18));
                break;
              case Loader.Wasm:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_WASM, MINIFY_19));
                break;
              case Loader.Napi:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_NAPI, MINIFY_20));
                break;
              case Loader.Base64:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_BASE64, MINIFY_21));
                break;
              case Loader.Dataurl:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_DATAURL, MINIFY_22));
                break;
              case Loader.Text:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_TEXT, MINIFY_23));
                break;
              case Loader.Bunsh:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_SH, MINIFY_24));
                break;
              case Loader.Sqlite:
              case Loader.SqliteEmbedded:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_SQLITE, MINIFY_25));
                break;
              case Loader.Html:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_HTML, MINIFY_26));
                break;
              case Loader.Md:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_MD, MINIFY_27));
                break;
              default:
                this.printWhitespacer(new Whitespacer(NORMAL_WITH_TYPE_C, MINIFY_28));
                break;
            }
          }
        }
        this.printSemicolonAfterStatement();
        if (this.asciiOnly && this.moduleInfo !== null) {
          // reshaped for borrowck — `module_info()` borrows `&mut self`,
          // so we re-borrow it between `name_for_symbol` calls instead of holding
          // a single long-lived `mi` across the whole block. `irp_id` is Copy.
          const mi = this.getModuleInfo()!;
          const irpId = mi.str(record.path.text);
          let fetchParameters: FetchParameters;
          if (this.asciiOnly) {
            const loader = record.loader;
            if (loader !== null) {
              switch (loader) {
                case Loader.Json:
                  fetchParameters = FETCH_PARAMETERS_Json;
                  break;
                case Loader.Jsx:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("jsx")));
                  break;
                case Loader.Js:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("js")));
                  break;
                case Loader.Ts:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("ts")));
                  break;
                case Loader.Tsx:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("tsx")));
                  break;
                case Loader.Css:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("css")));
                  break;
                case Loader.File:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("file")));
                  break;
                case Loader.Jsonc:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("jsonc")));
                  break;
                case Loader.Toml:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("toml")));
                  break;
                case Loader.Yaml:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("yaml")));
                  break;
                case Loader.Wasm:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("wasm")));
                  break;
                case Loader.Napi:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("napi")));
                  break;
                case Loader.Base64:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("base64")));
                  break;
                case Loader.Dataurl:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("dataurl")));
                  break;
                case Loader.Text:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("text")));
                  break;
                case Loader.Bunsh:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("sh")));
                  break;
                case Loader.Sqlite:
                case Loader.SqliteEmbedded:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("sqlite")));
                  break;
                case Loader.Html:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("html")));
                  break;
                case Loader.Json5:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("json5")));
                  break;
                case Loader.Xml:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("xml")));
                  break;
                case Loader.Md:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("md")));
                  break;
                default:
                  fetchParameters = fetchParametersHostDefined(mi.str(letters("c")));
                  break;
              }
            } else {
              fetchParameters = FETCH_PARAMETERS_None;
            }
          } else {
            fetchParameters = FETCH_PARAMETERS_None;
          }
          const phase = phaseDefer ? ModulePhase.Defer : ModulePhase.Evaluation;
          mi.requestModuleWithPhase(irpId, fetchParameters, phase);
          const name = storeRefAsPtr<Pinned<AstSImport>>(s)!.defaultName;
          if (name !== null) {
            const localName = this.nameForSymbol(name.ref_);
            const mi2 = this.getModuleInfo()!;
            const localNameId = mi2.str(localName);
            const defaultId = mi2.str(letters("default"));
            mi2.addImportInfoSingle(irpId, defaultId, localNameId, fetchParameters, false);
          }
          for (const item of sliceOf(storeRefAsPtr<Pinned<AstSImport>>(s)!.items)) {
            const localName = this.nameForSymbol(item.name.ref_);
            const mi2 = this.getModuleInfo()!;
            const localNameId = mi2.str(localName);
            const aliasId = mi2.str(item.alias);
            mi2.addImportInfoSingle(irpId, aliasId, localNameId, fetchParameters, false);
          }
          if ((record.flags & FLAGS_CONTAINS_IMPORT_STAR) !== 0) {
            const localName = this.nameForSymbol(storeRefAsPtr<Pinned<AstSImport>>(s)!.namespaceRef);
            const mi2 = this.getModuleInfo()!;
            const localNameId = mi2.str(localName);
            if (phaseDefer) {
              mi2.addImportInfoNamespaceDefer(irpId, localNameId, fetchParameters);
            } else {
              mi2.addImportInfoNamespace(irpId, localNameId, fetchParameters);
            }
          }
        }
        break;
      }
      case AstStmtDataKind.SBlock: {
        const s = other.value;
        this.printIndent();
        this.printBlock(stmt.loc, sliceOf(storeRefAsPtr<Pinned<Block>>(s)!.stmts), storeRefAsPtr<Pinned<Block>>(s)!.closeBraceLoc);
        this.printNewline();
        break;
      }
      case AstStmtDataKind.SDebugger:
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.print(letters("debugger"));
        this.printSemicolonAfterStatement();
        break;
      case AstStmtDataKind.SDirective: {
        const s = other.value;
        if (this.isJson2) unreachable();
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.printStringLiteralUtf8(s.value.value, false);
        this.printSemicolonAfterStatement();
        break;
      }
      case AstStmtDataKind.SBreak: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.print(letters("break"));
        const label = storeRefAsPtr<Pinned<Break>>(s)!.label;
        if (label !== null) {
          this.print(letters(" "));
          this.printSymbol(label.ref_);
        }
        this.printSemicolonAfterStatement();
        break;
      }
      case AstStmtDataKind.SContinue: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.print(letters("continue"));
        const label = storeRefAsPtr<Pinned<Continue>>(s)!.label;
        if (label !== null) {
          this.print(letters(" "));
          this.printSymbol(label.ref_);
        }
        this.printSemicolonAfterStatement();
        break;
      }
      case AstStmtDataKind.SReturn: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.print(letters("return"));
        const value = storeRefAsPtr<Pinned<Return>>(s)!.value;
        if (value !== null) {
          this.printSpace();
          this.printExpr(value, Level.Lowest, exprFlagNone());
        }
        this.printSemicolonAfterStatement();
        break;
      }
      case AstStmtDataKind.SThrow: {
        const s = other.value;
        this.printIndent();
        this.printSpaceBeforeIdentifier();
        this.addSourceMapping(stmt.loc);
        this.print(letters("throw"));
        this.printSpace();
        this.printExpr(storeRefAsPtr<Pinned<Throw>>(s)!.value, Level.Lowest, exprFlagNone());
        this.printSemicolonAfterStatement();
        break;
      }
      case AstStmtDataKind.SExpr: {
        const s = other.value;
        if (!this.options.minifyWhitespace && this.options.indent.count > 0) this.printIndent();
        this.stmtStart = this.writer.written();
        this.printExpr(storeRefAsPtr<Pinned<SExpr>>(s)!.value, Level.Lowest, exprFlagExprResultIsUnused());
        this.printSemicolonAfterStatement();
        break;
      }
      default: {
        const name = FromFrom(dataTag(other));
        unreachable();
      }
    }
    this.prevStmtTag = newTag;
    return true;
  }

  printImportRecordPath(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, importRecord: Pinned<ImportRecord>): void {
    if (this.isJson2) unreachable();
    const quote = bestQuoteCharForString(importRecord.path.text, false);
    this.print<u8>(quote);
    this.printStringCharactersUtf8(importRecord.path.text, quote);
    this.print<u8>(quote);
  }

  printDisabledImport(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>): void {
    this.printWhitespacer(new Whitespacer(PRINT_DISABLED_IMPORT_NORMAL, PRINT_DISABLED_IMPORT_MINIFY));
  }

  printForLoopInit(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, initSt: Stmt, extraFlags: u8): void {
    const data = initSt.data;
    switch (data.kind) {
      case AstStmtDataKind.SExpr:
        this.printExpr(
          storeRefAsPtr<Pinned<SExpr>>(data.value)!.value,
          Level.Lowest,
          (((((1 << ExprFlag.ForbidIn) & 255) | ((1 << ExprFlag.ExprResultIsUnused) & 255)) & 255) | extraFlags) & 255,
        );
        return;
      case AstStmtDataKind.SLocal: {
        const s = data.value;
        const flags = (1 << ExprFlag.ForbidIn) & 255;
        this.printDecls(
          storeRefAsPtr<Pinned<Local>>(s)!.kind,
          vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(s)!.decls),
          flags,
          false,
        );
        // for(;)
        return;
      }
      case AstStmtDataKind.SEmpty:
        return;
      default:
        unreachable();
    }
  }

  printIf(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, s: Pinned<AstSIf>, loc: Loc): void {
    // `else if` chains recurse here directly without passing through
    // `print_stmt`, so they need their own guard.
    if (!isSafeToRecurse(this.stackCheck)) {
      this.stackOverflowed = true;
      return;
    }
    this.printSpaceBeforeIdentifier();
    this.addSourceMapping(loc);
    this.print(letters("if"));
    this.printSpace();
    this.print(letters("("));
    this.printExpr(s.test, Level.Lowest, exprFlagNone());
    this.print(letters(")"));
    const data = s.yes.data;
    if (data.kind === AstStmtDataKind.SBlock) {
      const block = data.value;
      this.printSpace();
      this.printBlock(s.yes.loc, sliceOf(storeRefAsPtr<Pinned<Block>>(block)!.stmts), storeRefAsPtr<Pinned<Block>>(block)!.closeBraceLoc);
      if (s.no !== null) {
        this.printSpace();
      } else {
        this.printNewline();
      }
    } else if (printerWrapToAvoidAmbiguousElse(s.yes.data)) {
      this.printSpace();
      this.print(letters("{"));
      this.printNewline();
      this.indent();
      if (this.printStmt(s.yes) instanceof ThrownJsPrinterErrorError) {
        unreachable();
      }
      this.unindent();
      this.needsSemicolon = false;
      this.printIndent();
      this.print(letters("}"));
      if (s.no !== null) {
        this.printSpace();
      } else {
        this.printNewline();
      }
    } else {
      this.printNewline();
      this.indent();
      if (this.printStmt(s.yes) instanceof ThrownJsPrinterErrorError) {
        unreachable();
      }
      this.unindent();
      if (s.no !== null) this.printIndent();
    }
    const noBlock = s.no;
    if (noBlock !== null) {
      this.printSemicolonIfNeeded();
      this.printSpaceBeforeIdentifier();
      this.addSourceMapping(locToNullable(s.elseLoc) ?? noBlock.loc);
      this.print(letters("else"));
      const data = noBlock.data;
      if (data.kind === AstStmtDataKind.SBlock) {
        const block = data.value;
        this.printSpace();
        this.printBlock(noBlock.loc, sliceOf(storeRefAsPtr<Pinned<Block>>(block)!.stmts), null);
        this.printNewline();
        return;
      }
      if (data.kind === AstStmtDataKind.SIf) {
        const sIf = data.value;
        this.printIf(storeRefAsPtr<Pinned<AstSIf>>(sIf)!, noBlock.loc);
        return;
      }
      this.printNewline();
      this.indent();
      if (this.printStmt(noBlock) instanceof ThrownJsPrinterErrorError) {
        unreachable();
      }
      this.unindent();
    }
  }

  /**
   * A declarator whose pattern binds only names the linker bound to
   * exports, so it declares nothing.
   */
  bindsOnlyBoundImports(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, decl: Pinned<Decl>): boolean {
    const data = decl.binding.data;
    if (data.kind !== BKind.BObject) return false;
    const object = data.value;
    const properties = sliceOf(storeRefGet(object).properties);
    if (properties.length === 0) return false;
    const found = properties.every(item => {
      const data = item.value.data;
      return data.kind === BKind.BIdentifier && this.renamer.symbols.getConst(storeRefGet(data.value).ref)?.isBoundImportItem() === true;
    });
    return found;
  }

  printLocalStmt(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    loc: Loc,
    isExport: boolean,
    kind: AstSKind,
    decls: Lasting<Pinned<Decl>[]>,
  ): void {
    this.printSemicolonIfNeeded();
    this.printIndent();
    this.printSpaceBeforeIdentifier();
    this.printDeclStmt(loc, isExport, kind, decls);
  }

  /**
   * The initializer of such a declarator, as a statement. Its value is
   * `{}`, so an `await` of it is unused too.
   */
  printUnusedLoad(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, loc: Loc, value: Expr): void {
    if (value.data.kind === AstExprDataKind.EIdentifier) return;
    this.printSemicolonIfNeeded();
    if (!this.options.minifyWhitespace && this.options.indent.count > 0) this.printIndent();
    this.stmtStart = this.writer.written();
    this.addSourceMapping(loc);
    const data = value.data as AstExprData;
    if (data.kind === AstExprDataKind.EAwait) {
      const e = data.value;
      this.printSpaceBeforeIdentifier();
      this.print(letters("await"));
      this.printSpace();
      this.printExpr(storeRefAsPtr<Pinned<Await>>(e)!.value, levelSub(Level.Prefix, 1), exprFlagExprResultIsUnused());
    } else {
      this.printExpr(value, Level.Lowest, exprFlagExprResultIsUnused());
    }
    this.printSemicolonAfterStatement();
  }

  /**
   * The import `target` names: an import identifier, or a local a
   * pattern binds that the linker bound like one (`const { X } = await
   * import(…)`).
   */
  importRef(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, target: Expr): AstRef | null {
    const data = target.data;
    if (data.kind === AstExprDataKind.EImportIdentifier) {
      return data.value;
    }
    if (data.kind === AstExprDataKind.EIdentifier) {
      const id = data.value;
      if (this.options.hasDynamicImportItems && this.renamer.symbols.getConst(id)?.isBoundImportItem() === true) return id;
    }
    return null;
  }

  /**
   * `X.name` where the linker bound the access straight to an export
   * (`LinkerGraph::import_member_bindings`): the import identifier to
   * print in its place.
   */
  importMemberBinding(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, target: Expr, name: Bytes): Expr | null {
    const importRef = this.importRef(target);
    if (importRef === null) return null;
    const importMemberBindings = this.options.importMemberBindings;
    if (importMemberBindings === null) return null;
    const stringHashMaps = importMemberBindings.get(importRef, refHash, refEq);
    if (stringHashMaps === null) return null;
    const binding = stringHashMaps.inner.get(name);
    if (binding === null) return null;
    return Expr.init<ImportIdentifier>(newImportIdentifier(binding, false), target.loc, importIdentifierIntoDataStore);
  }

  tryToGetImportedEnumValue(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    target: Expr,
    name: Bytes,
  ): InlinedEnumValueDecoded | null {
    const base = this.importRef(target);
    if (base === null) return null;
    const ref_ = this.renamer.symbols.follow(base);
    const symbol = this.renamer.symbols.getConst(ref_);
    if (symbol !== null) {
      if (symbol.kind === AstSymbolKind.TsEnum) {
        const tsEnums: Pinned<
          ArrayHashMap<AstRef, Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>>
        > | null = this.options.tsEnums;
        const enumValue = tsEnums !== null ? tsEnums.get(ref_, refHash, refEq) : null;
        if (enumValue !== null) {
          const value = enumValue.inner.get(name);
          if (value !== null) return value;
        }
      }
    }
    return null;
  }

  printInlinedEnum(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    inlined: InlinedEnumValueDecoded,
    comment: Bytes,
    level: Level,
  ): void {
    if (inlined.kind === InlinedEnumValueDecodedKind.Number) {
      const num = inlined.value;
      this.printNumber(num, level);
    } else {
      const str = inlined.value;
      // TODO: extract printString
      // Arena-owned `*const EString` (encoded non-null at NaN-box time);
      // wrap via the safe `From<NonNull>` ctor — printer only reads it.
      this.printExpr(new Expr(LOC_EMPTY, { kind: AstExprDataKind.EString, value: storeRefFrom<Pinned<EString>>(str!) }), level, 0);
    }
    if (!this.options.minifyWhitespace && !this.options.minifyIdentifiers) {
      // TODO: rewrite this to handle </script>
      if (!contains(comment, letters("*/"))) {
        this.print(letters(" /* "));
        this.print(comment);
        this.print(letters(" */"));
      }
    }
  }

  printDeclStmt(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    loc: Loc,
    isExport: boolean,
    kind: AstSKind,
    decls: Lasting<Pinned<Decl>[]>,
  ): void {
    if (isExport) this.print(letters("export "));
    this.addSourceMapping(loc);
    const tlm = this.asciiOnly && isExport;
    this.printDecls(kind, decls, exprFlagNone(), tlm);
    this.printSemicolonAfterStatement();
  }

  printIdentifier(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, identifier: Bytes): void {
    "use inline";
    if (this.asciiOnly) {
      this.printIdentifierAsciiOnly(identifier);
      return;
    }
    this.print(identifier);
  }

  printIdentifierAsciiOnly(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, identifier: Bytes): void {
    // Fast path: ~all identifiers are pure ASCII. A single SIMD scan + one
    // print() beats the per-byte CodepointIterator loop below. Valid JS
    // identifier bytes in the ASCII range are [$_a-zA-Z0-9], so the < 0x80
    // check is equivalent to the FIRST_ASCII..=LAST_ASCII range here.
    if (isAllAscii(identifier)) {
      this.print(identifier);
      return;
    }
    let asciiStart: usize = 0;
    let isAscii2: boolean = false;
    const iter = NewCodePointIterator.init(identifier);
    let cursor = Cursor.default();
    for (;;) {
      const ref = new Ref<Cursor>(cursor);
      const result = iter.next(ref);
      cursor = ref.value;
      if (!result) break;
      if (cursor.c >>> 0 >= 32 && cursor.c >>> 0 <= 126) {
        if (!isAscii2) {
          asciiStart = cursor.i;
          isAscii2 = true;
        }
      } else {
        if (isAscii2) {
          this.print(cut(identifier, asciiStart, cursor.i));
          isAscii2 = false;
        }
        this.print(letters("\\u{"));
        this.fmt(cursor.c.toString(16));
        this.print(letters("}"));
      }
    }
    if (isAscii2) {
      this.print(cut(identifier, asciiStart));
    }
  }

  printIdentifierUtf16(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    name: Lasting<u16[]>,
  ): true | ThrownJsPrinterErrorError {
    const n = name.length;
    let i: usize = 0;
    while (i < n) {
      let c: u32 = name[i];
      i++;
      if (u16IsLead(name[i - 1]) && i < n) {
        // INTENTIONALLY no `u16_is_trail` check.
        c = u16GetSupplementary(name[i - 1], name[i]);
        i++;
      }
      if (this.asciiOnly && c > LAST_ASCII) {
        if (c <= 0xffff) {
          this.print(bmpEscape(c));
        } else {
          this.print(letters("\\u"));
          const tmp = zeros(4);
          const len = encodeWtf8Rune(tmp, c);
          this.print(cut(tmp, 0, len));
        }
        continue;
      }
      const tmp = zeros(4);
      const len = encodeWtf8Rune(tmp, c);
      this.print(cut(tmp, 0, len));
    }
    return true;
  }

  printNumber(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, value: number, level: Level): void {
    const absValue = numberAbs(+value);
    if (this.isJson2 && !numberIsFinite(+value)) {
      // JSON has no token for these. As JSON.stringify.
      this.printSpaceBeforeIdentifier();
      this.print(letters("null"));
      return;
    }
    if (!rawEquals(value, value)) {
      this.printSpaceBeforeIdentifier();
      this.print(letters("NaN"));
      return;
    }
    if (numberIsInfinite(+value)) {
      const isNegInf = numberIsSignNegative(+value);
      const wrap =
        ((!this.options.hasRunSymbolRenamer || this.options.minifySyntax) && levelGte(level, Level.Multiply)) ||
        (isNegInf && levelGte(level, Level.Prefix));
      if (wrap) this.print(letters("("));
      if (isNegInf) {
        this.printSpaceBeforeOperator(Code.UnNeg);
        this.print(letters("-"));
      } else {
        this.printSpaceBeforeIdentifier();
      }
      // If we are not running the symbol renamer, we must not print "Infinity".
      if (!this.options.minifySyntax && this.options.hasRunSymbolRenamer) {
        this.print(letters("Infinity"));
      } else if (this.options.minifyWhitespace) {
        this.print(letters("1/0"));
      } else {
        this.print(letters("1 / 0"));
      }
      if (wrap) {
        this.print(letters(")"));
        return;
      }
      return;
    }
    if (!numberIsSignNegative(+value)) {
      this.printSpaceBeforeIdentifier();
      this.printNonNegativeFloat(absValue);
      // Remember the end of the latest number
      this.prevNumEnd = this.writer.written();
      return;
    }
    if (levelGte(level, Level.Prefix)) {
      // Expressions such as "(-1).toString" need to wrap negative numbers.
      // Instead of testing for "value < 0" we test for "signbit(value)" and
      // "!isNaN(value)" because we need this to be true for "-0" and "-0 < 0"
      // is false.
      this.print(letters("(-"));
      this.printNonNegativeFloat(absValue);
      this.print(letters(")"));
      return;
    }
    this.printSpaceBeforeOperator(Code.UnNeg);
    this.print(letters("-"));
    this.printNonNegativeFloat(absValue);
    // Remember the end of the latest number
    this.prevNumEnd = this.writer.written();
  }

  printIndentedComment(this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>, text: Bytes): void {
    let text2 = text;
    if (startsWithText(text2, "/*")) {
      // Re-indent multi-line comments
      for (;;) {
        const newlineIndex = immutableIndexOfChar(text2, 10);
        if (newlineIndex === null) break;
        // Skip over \r if it precedes \n
        if (newlineIndex > 0 && text2[newlineIndex - 1] === 13) {
          this.print(cut(text2, 0, newlineIndex - 1));
          this.print(letters("\n"));
        } else {
          this.print(cut(text2, 0, newlineIndex + 1));
        }
        this.printIndent();
        text2 = cut(text2, newlineIndex + 1);
      }
      this.print(text2);
      this.printNewline();
      return;
    }
    // Print a mandatory newline after single-line comments
    if (text2.length !== 0 && text2[text2.length - 1] === 13) text2 = cut(text2, 0, text2.length - 1);
    this.print(text2);
    this.print(letters("\n"));
  }

  static init<ASCII_ONLY extends Exact<boolean>, IS_JSON extends Exact<boolean>, GENERATE_SOURCE_MAP extends Exact<boolean>>(
    writer: Pinned<Writer>,
    importRecords: Lasting<Pinned<ImportRecord>[]>,
    opts: Pinned<Options>,
    renamer: Renamer,
    sourceMapBuilder: Pinned<NewBuilder>,
    asciiOnly: ASCII_ONLY,
    generateSourceMap: GENERATE_SOURCE_MAP,
    isJson: IS_JSON,
  ): Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP> {
    "use inline";
    // The stack is as deep as the parser needs it, and indentation grows with the square of the depth.
    return new Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>(
      importRecords,
      /* needsSemicolon */ false,
      /* stmtStart */ -1,
      /* options */ opts.moved(),
      /* exportDefaultStart */ -1,
      /* arrowExprStart */ -1,
      /* forOfInitStart */ -1,
      /* prevOp */ Code.BinAdd,
      /* prevOpEnd */ -1,
      /* prevNumEnd */ -1,
      /* prevRegExpEnd */ -1,
      writer,
      renamer,
      /* prevStmtTag */ AstStmtTag.SEmpty,
      sourceMapBuilder.moved(),
      /* temporaryBindings */ new Vec<Pinned<AstBProperty>>(),
      /* binaryExpressionStack */ new Records<BinaryExpressionVisitor>(),
      withAtMost(init(), 0x800000),
      /* stackOverflowed */ false,
      /* wasLazyExport */ false,
      /* moduleInfo */ null,
      asciiOnly,
      generateSourceMap,
      isJson,
    );
  }

  printDevServerModule(
    this: Pinned<Printer<ASCII_ONLY, IS_JSON, GENERATE_SOURCE_MAP>>,
    source: Pinned<Source>,
    ast: BundledAstView,
    part: Pinned<Part>,
  ): void {
    this.indent();
    this.printIndent();
    this.printStringLiteralUtf8(source.path.pretty, false);
    const stmts = sliceOf(part.stmts);
    const func = storeRefAsPtr<Pinned<EFunction>>(
      dataEFunction(storeRefAsPtr<Pinned<SExpr>>(dataSExpr(stmts[0].data)!)!.value.data)!,
    )!.func;
    // Special-case lazy-export AST. The `SLazyExport` stmt is only
    // still present when linking skipped `generate_code_for_lazy_export`
    // (the dev server's incremental graph); the full `link()` used by
    // `bun build --format=internal_bake_dev` rewrites it into a
    // `module.exports = ...` assignment printed by the CommonJS branch
    // below.
    const bodyStmts = sliceOf(func.body.stmts);
    if (ast.hasLazyExport) {
      if (bodyStmts.length > 0) {
        const data = bodyStmts[0].data;
        const lazy = data.kind === AstStmtDataKind.SLazyExport ? data.value : null;
        if (lazy !== null) {
          this.printFnArgs(func.openParensLoc, sliceOf(func.args), (func.flags & (1 << FlagsFunction.HasRestArg)) !== 0, false);
          this.printSpace();
          this.print(letters("{\n"));
          if (lazy.value.kind !== AstExprDataKind.EUndefined) {
            this.indent();
            this.printIndent();
            this.printSymbol(this.options.hmrRef);
            this.print(letters(".cjs.exports = "));
            this.printExpr(new Expr(bodyStmts[0].loc, lazy.value), Level.Comma, 0);
            this.print(letters("; // bun .s_lazy_export\n"));
            this.unindent();
          }
          this.printIndent();
          this.print(letters("},\n"));
          return;
        }
      }
    }
    // ESM is represented by an array tuple [ dependencies, exports, starImports, load, async ];
    if (ast.exportsKind === ExportsKind.Esm) {
      this.print(letters(": [ ["));
      // Print the dependencies.
      if (stmts.length > 1) {
        this.indent();
        this.print(letters("\n"));
        for (let i = 1; i < stmts.length; i++) {
          const stmt = stmts[i];
          this.printIndent();
          const import_ = dataSImport(stmt.data)!;
          const record = this.importRecord(storeRefAsPtr<Pinned<AstSImport>>(import_)!.importRecordIndex);
          this.printStringLiteralUtf8(record.path.pretty, false);
          const x = sliceOf(storeRefAsPtr<Pinned<AstSImport>>(import_)!.items).length;
          const itemCount = (bitOf(storeRefAsPtr<Pinned<AstSImport>>(import_)!.defaultName !== null) + x) >>> 0;
          this.fmt(`, ${itemCount},`);
          if (itemCount === 0) {
            // Add a comment explaining why the number could be zero
            this.print(
              !locIsEmpty(storeRefAsPtr<Pinned<AstSImport>>(import_)!.starNameLoc)
                ? letters(" // namespace import")
                : letters(" // bare import"),
            );
          } else {
            if (storeRefAsPtr<Pinned<AstSImport>>(import_)!.defaultName !== null) this.print(letters(' "default",'));
            for (const item of sliceOf(storeRefAsPtr<Pinned<AstSImport>>(import_)!.items)) {
              this.print(letters(" "));
              this.printStringLiteralUtf8(item.alias, false);
              this.print(letters(","));
            }
          }
          this.print(letters("\n"));
        }
        this.unindent();
        this.printIndent();
      }
      this.print(letters("], ["));
      // Print the exports
      if (ast.namedExports.inner.count() > 0) {
        this.indent();
        let len: usize = USIZE_MAX;
        for (const key of ast.namedExports.inner.getKeys()) {
          if (len > 120) {
            this.printNewline();
            this.printIndent();
            len = 0;
          } else {
            this.print(letters(" "));
          }
          len += key.length;
          this.printStringLiteralUtf8(key, false);
          this.print(letters(","));
        }
        this.unindent();
        this.printNewline();
        this.printIndent();
      }
      this.print(letters("], ["));
      // Print export stars
      this.indent();
      let hadAnyStars: boolean = false;
      for (const star of ast.exportStarImportRecords) {
        const record = this.importRecord(star);
        if (record.path.isDisabled) continue;
        hadAnyStars = true;
        this.printNewline();
        this.printIndent();
        this.printStringLiteralUtf8(record.path.pretty, false);
        this.print(letters(","));
      }
      this.unindent();
      if (hadAnyStars) {
        this.printNewline();
        this.printIndent();
      }
      this.print(letters("], "));
      // Print the code
      if (ast.hasTopLevelAwait) this.print(letters("async"));
      this.printFnArgs(func.openParensLoc, sliceOf(func.args), (func.flags & (1 << FlagsFunction.HasRestArg)) !== 0, false);
      this.print(letters(" => {\n"));
      this.indent();
      this.printBlockBody(sliceOf(func.body.stmts));
      this.unindent();
      this.printIndent();
      // Print isAsync
      this.print(letters("}, "));
      this.print(ast.hasTopLevelAwait ? letters("true") : letters("false"));
      this.print(letters("],\n"));
    } else {
      this.printFunc(func);
      this.print(letters(",\n"));
    }
    this.unindent();
  }
}

/**
 * The handling of binary expressions is convoluted because we're using
 * iteration on the heap instead of recursion on the call stack to avoid
 * stack overflow for deeply-nested ASTs. See the comments for the similar
 * code in the JavaScript parser for details.
 */
class BinaryExpressionVisitor implements Value {
  constructor(
    public e: Pinned<Binary>,
    public level: Level,
    public flags: u8,
    public leftLevel: Level,
    public leftFlags: u8,
    public entry: Op,
    public wrap: boolean,
    public rightLevel: Level,
  ) {}

  moved(): BinaryExpressionVisitor {
    return new BinaryExpressionVisitor(
      this.e,
      this.level,
      this.flags,
      this.leftLevel,
      this.leftFlags,
      this.entry,
      this.wrap,
      this.rightLevel,
    );
  }

  become(this: Pinned<BinaryExpressionVisitor>, other: BinaryExpressionVisitor): void {
    this.e = other.e;
    this.level = other.level;
    this.flags = other.flags;
    this.leftLevel = other.leftLevel;
    this.leftFlags = other.leftFlags;
    this.entry = other.entry;
    this.wrap = other.wrap;
    this.rightLevel = other.rightLevel;
  }
}

class FmtAdapter implements Value {
  constructor(public writer: Pinned<Writer>) {}

  writeStr(this: Pinned<FmtAdapter>, s: string): true | null {
    "use inline";
    this.writer.printSliceBytes(bytesNear(s));
    return true;
  }
}

function printerBestQuoteCharForEString<IS_JSON extends Exact<boolean>>(str: Pinned<EString>, allowBacktick: boolean, isJson: IS_JSON): u8 {
  if (isJson) return ch('"');
  if (str.isUtf8()) return bestQuoteCharForString<Bytes>(str.slice8(), allowBacktick);
  return bestQuoteCharForString<Lasting<u16[]>>(slice16ForQuotes(str), allowBacktick);
}

function partClone(p: Pinned<TemplatePart>): TemplatePart {
  const { value: x, tailLoc: x2, tail: x3 } = p;
  const tail: TemplateContents =
    x3.kind === TemplateContentsKind.Cooked
      ? { kind: TemplateContentsKind.Cooked, value: x3.value.shallowClone() }
      : { kind: TemplateContentsKind.Raw, value: x3.value };
  return new TemplatePart(x, x2, tail);
}

function printerWrapToAvoidAmbiguousElse(s_: AstStmtData): boolean {
  let s = s_;
  for (;;) {
    const x = s;
    switch (x.kind) {
      case AstStmtDataKind.SIf: {
        const index = x.value;
        const no = storeRefAsPtr<Pinned<AstSIf>>(index)!.no;
        if (no !== null) {
          s = no.data;
        } else {
          return true;
        }
        break;
      }
      case AstStmtDataKind.SFor: {
        const current = x.value;
        s = storeRefAsPtr<Pinned<For>>(current)!.body.data;
        break;
      }
      case AstStmtDataKind.SForIn: {
        const current = x.value;
        s = storeRefAsPtr<Pinned<ForIn>>(current)!.body.data;
        break;
      }
      case AstStmtDataKind.SForOf: {
        const current = x.value;
        s = storeRefAsPtr<Pinned<ForOf>>(current)!.body.data;
        break;
      }
      case AstStmtDataKind.SWhile: {
        const current = x.value;
        s = storeRefAsPtr<Pinned<While>>(current)!.body.data;
        break;
      }
      case AstStmtDataKind.SWith: {
        const current = x.value;
        s = storeRefAsPtr<Pinned<With>>(current)!.body.data;
        break;
      }
      case AstStmtDataKind.SLabel: {
        const current = x.value;
        s = storeRefAsPtr<Pinned<Label>>(current)!.stmt.data;
        break;
      }
      default:
        return false;
    }
  }
}

function u8PrintInto_MutJsPrinterWriterBufferWriter(self: u8, w: Pinned<Writer>): void {
  w.printByteU8(self);
}

function u8sPrintInto_MutJsPrinterWriterBufferWriter(self: Bytes, w: Pinned<Writer>): void {
  w.printSliceBytes(self);
}

function stdWriter(self: Pinned<Writer>): StdWriterAdapter {
  return new StdWriterAdapter(self);
}

class StdWriterAdapter implements Value {
  constructor(public value: Pinned<Writer>) {}

  writeAll(this: Pinned<StdWriterAdapter>, bytes: Bytes): void {
    this.value.printSliceBytes(bytes);
  }
}

export class Writer implements Value {
  constructor(readonly ctx: Inline<Pinned<BufferWriter>>) {}

  become(this: Pinned<Writer>, other: Writer): void {
    this.ctx.become(other.ctx);
  }

  static default(): Writer {
    "use inline";
    return new Writer(BufferWriter.default().moved());
  }

  static init(ctx: Pinned<BufferWriter>): Writer {
    return new Writer(ctx.moved());
  }

  takeBuffer(this: Pinned<Writer>): MutableString {
    "use inline";
    return this.ctx.writerContextTakeBuffer();
  }

  slice(this: Pinned<Writer>): Bytes {
    return this.ctx.slice();
  }

  prevChar(this: Pinned<Writer>): u8 {
    "use inline";
    return this.ctx.writerContextGetLastByte();
  }

  prevPrevChar(this: Pinned<Writer>): u8 {
    "use inline";
    return this.ctx.writerContextGetLastLastByte();
  }

  reserve(this: Pinned<Writer>, count: u64): void {
    this.ctx.reserveNextU64(count);
  }

  printByte(this: Pinned<Writer>, b: u8): void {
    this.ctx.writeByteU8(b);
  }

  printSlice(this: Pinned<Writer>, s: Bytes): void {
    this.ctx.writeAllBytes(s);
  }

  done(this: Pinned<Writer>): void {
    "use inline";
    this.ctx.done();
  }

  /** Bytes in `ctx`'s buffer. The printer's position fields use -1 for "none". */
  written(this: Pinned<Writer>): i32 {
    return this.ctx.slice().length | 0;
  }

  writerTraitPrevChar(this: Pinned<Writer>): u8 {
    "use inline";
    return this.prevChar();
  }

  writerTraitPrevPrevChar(this: Pinned<Writer>): u8 {
    "use inline";
    return this.prevPrevChar();
  }

  printByteU8(this: Pinned<Writer>, b: u8): void {
    this.printByte(b);
  }

  printSliceBytes(this: Pinned<Writer>, s: Bytes): void {
    this.printSlice(s);
  }

  reserveU64(this: Pinned<Writer>, count: u64): void {
    this.reserve(count);
  }

  writerTraitSlice(this: Pinned<Writer>): Bytes {
    return this.slice();
  }

  writerTraitDone(this: Pinned<Writer>): void {
    "use inline";
    this.done();
  }

  writerTraitTakeBuffer(this: Pinned<Writer>): MutableString {
    "use inline";
    return this.takeBuffer();
  }
}
export class BufferWriter implements Value {
  constructor(
    readonly buffer: Inline<Pinned<MutableString>>,
    /**
     * Watermark into `buffer.list` set by `done()`. Rust can't keep a
     * self-borrowing slice in a field, so store the length and
     * reslice on read (`written()` / `written_without_trailing_zero()`). Avoids the O(n)
     * `to_vec().into_boxed_slice()` copy the previous port did on every `done()`.
     */
    public writtenLen: usize,
    public appendNewline: boolean,
  ) {}

  moved(): BufferWriter {
    return new BufferWriter(this.buffer.moved(), this.writtenLen, this.appendNewline);
  }

  become(this: Pinned<BufferWriter>, other: BufferWriter): void {
    this.buffer.become(other.buffer);
    this.writtenLen = other.writtenLen;
    this.appendNewline = other.appendNewline;
  }

  static default(): Pinned<BufferWriter> {
    return BufferWriter.default2();
  }

  static default2(): BufferWriter {
    "use inline";
    return new BufferWriter(MutableString.default().moved(), 0, false);
  }

  takeBuffer(this: Pinned<BufferWriter>): MutableString {
    "use inline";
    const old = pinned(this.buffer.moved());
    this.buffer.become(MutableString.initEmpty());
    return old.moved();
  }

  getWritten(this: Pinned<BufferWriter>): Bytes {
    return this.buffer.list.bytes();
  }

  /** Slice set by `done()` — zero-cost reslice of `buffer`. */
  written(this: Pinned<BufferWriter>): Bytes {
    "use inline";
    return cut(this.buffer.list.room, 0, this.writtenLen);
  }

  static init(): BufferWriter {
    "use inline";
    return new BufferWriter(new MutableString(new Buf()), 0, false);
  }

  writeByte(this: Pinned<BufferWriter>, byte: u8): void {
    this.buffer.list.push(byte);
  }

  writeAll(this: Pinned<BufferWriter>, bytes: Bytes): void {
    this.buffer.list.add(bytes);
  }

  slice(this: Pinned<BufferWriter>): Bytes {
    return this.buffer.list.bytes();
  }

  /**
   * `prev_char` for the printer. The 2-byte window the printer queries is
   * derived lazily from the tail of `buffer` here (a rare query site) rather
   * than maintained after every `write_byte`/`write_all` (the hot path).
   */
  getLastByte(this: Pinned<BufferWriter>): u8 {
    "use inline";
    const list = this.buffer.list;
    const len = list.length;
    if (len >= 1) return list.room[len - 1];
    return 0;
  }

  getLastLastByte(this: Pinned<BufferWriter>): u8 {
    "use inline";
    const list = this.buffer.list;
    const len = list.length;
    if (len >= 2) return list.room[len - 2];
    return 0;
  }

  reserveNext(this: Pinned<BufferWriter>, count: u64): void {
    "use inline";
    const n = usizeOf(count);
    this.buffer.list.reserve(n);
  }

  reset(this: Pinned<BufferWriter>): void {
    "use inline";
    this.buffer.reset();
    this.writtenLen = 0;
  }

  writtenWithoutTrailingZero(this: Pinned<BufferWriter>): Bytes {
    "use inline";
    let written = cut(this.buffer.list.room, 0, this.writtenLen);
    while (written.length !== 0 && written[written.length - 1] === 0) {
      written = cut(written, 0, written.length - 1);
    }
    return written;
  }

  done(this: Pinned<BufferWriter>): void {
    "use inline";
    if (this.appendNewline) {
      this.appendNewline = false;
      this.buffer.list.push(10);
    }
    this.writtenLen = this.buffer.list.length;
  }

  writeByteU8(this: Pinned<BufferWriter>, c: u8): void {
    this.writeByte(c);
  }

  writeAllBytes(this: Pinned<BufferWriter>, buf: Bytes): void {
    this.writeAll(buf);
  }

  writerContextGetLastByte(this: Pinned<BufferWriter>): u8 {
    "use inline";
    return this.getLastByte();
  }

  writerContextGetLastLastByte(this: Pinned<BufferWriter>): u8 {
    "use inline";
    return this.getLastLastByte();
  }

  reserveNextU64(this: Pinned<BufferWriter>, count: u64): void {
    this.reserveNext(count);
  }

  writerContextSlice(this: Pinned<BufferWriter>): Bytes {
    return this.slice();
  }

  writerContextTakeBuffer(this: Pinned<BufferWriter>): MutableString {
    "use inline";
    return this.takeBuffer();
  }

  writerContextDone(this: Pinned<BufferWriter>): void {
    "use inline";
    this.done();
  }
}

export const enum Format {
  Esm,
  EsmAscii,
}

const enum GenerateSourceMap {
  Disable,
  Lazy,
  Eager,
}

/**
 * Const-fn helpers so a `bool` const-generic can pick the variant inside a
 * `{ ... }` const argument (`generic_const_exprs` rejects raw `if`).
 */
function generateSourceMapLazyIf(generate: boolean): GenerateSourceMap {
  "use inline";
  if (generate) return GenerateSourceMap.Lazy;
  return GenerateSourceMap.Disable;
}

function generateSourceMapEagerIf(generate: boolean): GenerateSourceMap {
  "use inline";
  if (generate) return GenerateSourceMap.Eager;
  return GenerateSourceMap.Disable;
}

function getSourceMapBuilder<IS_BUN_PLATFORM extends Exact<boolean>>(
  generateSourceMap: GenerateSourceMap,
  opts: Pinned<Options>,
  source: Pinned<Source>,
  approximateNewlineCount: usize,
  isBunPlatform: IS_BUN_PLATFORM,
): NewBuilder {
  if (generateSourceMap === GenerateSourceMap.Disable) return NewBuilder.default();
  // opts.source_map_allocator orelse opts.allocator — allocator dropped
  const x = pinned(
    SourceMapFormat.init((isBunPlatform || opts.internalSourceMap) && (generateSourceMap as GenerateSourceMap) === GenerateSourceMap.Lazy),
  );
  const table = opts.lineOffsetTables;
  opts.lineOffsetTables = null;
  const builder = pinned(
    new NewBuilder(
      /* sourceMap */ x.moved(),
      table !== null
        ? { kind: LineOffsetTablesKind.Borrowed, value: table }
        : table === null && (generateSourceMap as GenerateSourceMap) === GenerateSourceMap.Lazy
          ? { kind: LineOffsetTablesKind.Deferred, contents: source.getContents(), approximateLineCount: approximateNewlineCount }
          : { kind: LineOffsetTablesKind.None },
      /* prevState */ SourceMapState.default(),
      /* lastGeneratedUpdate */ 0,
      /* generatedColumn */ 0,
      /* prevLoc */ LOC_EMPTY,
      /* hasPrevState */ false,
      /* lineOffsetTableByteOffsetList */ [],
      /* lineOffsetTableFirstNonAscii */ [],
      /* lineStartsWithMapping */ false,
      /* coverLinesWithoutMappings */ true,
    ),
  );
  // Pre-size the VLQ mappings buffer. With `--minify` we emit roughly one
  // mapping per token; growing from 0 by doubling means ~16 reallocs and
  // O(n) memmoves on a large module. The estimate is intentionally
  // conservative — undershooting still saves the early small reallocs and
  // the buffer doubles from there. Only the bundler/external path uses
  // `data` directly; the internal (Lazy) path writes through
  // `internal` and would just waste the reservation.
  if (builder.sourceMap.ctx.internal === null) {
    const hint = Math.max(Math.trunc(cowDeref_U8s(source.contents).length / 4), saturatingMulUsize(approximateNewlineCount, 4));
    builder.sourceMap.ctx.data.growIfNeeded(hint);
  }
  return builder.moved();
}

export function printAst<ASCII_ONLY extends Exact<boolean>, GENERATE_SOURCE_MAP extends Exact<boolean>>(
  writer: Pinned<Writer>,
  tree: Pinned<Ast>,
  symbols: Pinned<AstSymbolMap>,
  source: Pinned<Source>,
  opts: Pinned<Options>,
  asciiOnly: ASCII_ONLY,
  generateSourceMap: GENERATE_SOURCE_MAP,
): usize | ThrownJsPrinterErrorError {
  // Declared out here so that what `renamer` borrows outlives the branch that makes it.
  // `Scope` isn't `Copy` here and the only
  // consumer (`compute_reserved_names_for_scope`) walks `members`/`generated`/
  // `children` — never `parent` — so we re-point at the in-place
  // `tree.module_scope` instead (lives for `'a`).
  const moduleScope = tree.moduleScope;
  const stableSourceIndices = source.index;
  let minifyRenamer: Pinned<MinifyRenamer>;
  let renamer: Renamer;
  if (opts.minifyIdentifiers) {
    // Pinned before the reserved names are computed so no slot takes one of these names.
    const all: Lasting<u64[]> = [tree.moduleRef, tree.exportsRef, tree.requireRef];
    const values = tree.namedExports.inner.getValues<NamedExport, Vec<NamedExport>, NamedExport>();
    for (const ref_ of all) {
      let ref2 = ref_;
      // `export var t; var t` exports a linked ref, and the renamer names the symbol it links to.
      for (;;) {
        const symbol = symbols.getMut(ref2);
        if (symbol === null) break;
        symbol.setMustNotBeRenamed(true);
        if (!symbol.hasLink()) break;
        ref2 = symbol.link;
      }
    }
    for (const value of values) {
      let ref_ = value.ref_;
      for (;;) {
        const symbol = symbols.getMut(ref_);
        if (symbol === null) break;
        symbol.setMustNotBeRenamed(true);
        if (!symbol.hasLink()) break;
        ref_ = symbol.link;
      }
    }
    const reservedNames = pinned(computeInitialReservedNames(opts.moduleType));
    for (const child of vecSlice<Vec<Pinned<Scope>>, Pinned<Scope>>(moduleScope.children)) {
      // `StoreRef<Scope>` has safe `DerefMut`; copy the handle to a mut
      // local so the write goes through the encapsulated arena invariant
      // rather than an open-coded `(*ptr).field = …`.
      const next = storeRefFrom(moduleScope);
      storeRefAsPtr<Pinned<Scope>>(child)!.parent = next;
    }
    computeReservedNamesForScope(moduleScope, symbols, reservedNames);
    minifyRenamer = MinifyRenamer.init(tree.nestedScopeSlotCounts, reservedNames);
    const topLevelSymbols = pinned(new Vec<StableSymbolCount>());
    const { usesExportsRef, usesModuleRef, exportsRef, moduleRef, parts } = tree;
    if (usesExportsRef) minifyRenamer.accumulateSymbolUseCount(symbols, topLevelSymbols, exportsRef, 1, [stableSourceIndices]);
    if (usesModuleRef) minifyRenamer.accumulateSymbolUseCount(symbols, topLevelSymbols, moduleRef, 1, [stableSourceIndices]);
    for (const part of parts.all()) {
      minifyRenamer.accumulateSymbolUseCounts(symbols, topLevelSymbols, part.symbolUses, [stableSourceIndices]);
      for (const declaredRef of part.declaredSymbols.refs()) {
        minifyRenamer.accumulateSymbolUseCount(symbols, topLevelSymbols, declaredRef, 1, [stableSourceIndices]);
      }
    }
    sortPart(topLevelSymbols.room, 0, topLevelSymbols.length, (x, y) => StableSymbolCount.lessThan(x, y));
    minifyRenamer.allocateTopLevelSymbolSlots(symbols, topLevelSymbols.all());
    // `None` if the JS parser did not build `tree`: an empty file, a data loader.
    const treeCharFreq = tree.charFreq;
    const charFreq = treeCharFreq !== null ? copied64I32(treeCharFreq) : filled64I32(0);
    const result = minifyRenamer.assignNamesByFrequency(charFreqCompile(charFreq));
    if (result instanceof ThrownJsPrinterErrorError) return result;
    renamer = minifyRenamer.asRenamer(symbols);
  } else {
    renamer = Renamer.noOp(symbols, source);
  }
  // `is_bun_platform = ascii_only` for printAst.
  // Pre-size the output buffer ~proportional to the source. Transpiled output
  // is almost always within a small factor of the input, so reserving up front
  // keeps the per-token appends below from repeatedly growing+memmoving the
  // backing `Vec`. Cheap no-op on a reused (already-grown) writer.
  writer.reserve(u64(source.getContents().length));
  opts.hasDeferredRequires = tree.hasDeferredRequires;
  const sourceMapBuilder = pinned(
    getSourceMapBuilder(generateSourceMapLazyIf(generateSourceMap), opts, source, tree.approximateNewlineCount, asciiOnly),
  );
  const printer = pinned(
    Printer.init(writer, tree.importRecords.all(), opts, renamer, sourceMapBuilder, asciiOnly, generateSourceMap, false),
  );
  printer.wasLazyExport = tree.hasLazyExport;
  // Borrowck: `opts` was moved into `Printer::init`; populate
  // `printer.module_info` by taking it back out of `printer.options`
  // (see `print_with_writer_and_platform`).
  if (asciiOnly) {
    const old = printer.options.moduleInfo;
    printer.options.moduleInfo = null;
    printer.moduleInfo = old;
  }
  printer.binaryExpressionStack.become(new Records<BinaryExpressionVisitor>());
  // The directive prologue comes ahead of every statement the printer adds.
  for (const stmt of tree.directives) {
    const result = printer.printStmt(stmt);
    if (result instanceof ThrownJsPrinterErrorError) return result;
    printer.printSemicolonIfNeeded();
  }
  if (!printer.options.bundling && tree.usesRequireRef && tree.exportsKind === ExportsKind.Esm && printer.options.target === Target.Bun) {
    // Hoist the `var {require}=import.meta;` declaration. Previously,
    // `import.meta.require` was inlined into transpiled files, which
    // meant calling `func.toString()` on a function with `require`
    // would observe `import.meta.require` inside of the source code.
    // https://github.com/oven-sh/bun/issues/15738#issuecomment-2574283514
    //
    // This is never a symbol collision because `uses_require_ref` means
    // `require` must be an unbound variable.
    printer.print<Bytes>(letters("var {require}=import.meta;"));
    if (asciiOnly) {
      const mi = printer.moduleInfo;
      if (mi !== null) mi.flags.containsImportMeta = true;
    }
  }
  for (const part of tree.parts.all()) {
    for (const stmt of sliceOf(part.stmts)) {
      const result = printer.printStmt(stmt);
      if (result instanceof ThrownJsPrinterErrorError) return result;
      printer.printSemicolonIfNeeded();
    }
  }
  const result = printer.checkStackOverflow();
  if (result instanceof ThrownJsPrinterErrorError) return result;
  const haveModuleInfo = asciiOnly && printer.moduleInfo !== null;
  if (haveModuleInfo) {
    const mi = printer.moduleInfo;
    if (mi === null) unreachable();
    if (mi.finalize() === null) {
      return new ThrownJsPrinterErrorError({ kind: ErrorKind.Alloc });
    }
  }
  if (generateSourceMap) {
    const handler = printer.options.sourceMapHandler;
    if (handler !== null) {
      // WriterTrait exposes the written buffer via `slice()`.
      const chunk = pinned(printer.sourceMapBuilder.generateChunk(printer.writer.writerTraitSlice()));
      const mi = printer.moduleInfo;
      const onSourceMapChunk = handler.onSourceMapChunk(chunk, source, printer.writer.ctx.buffer, mi);
      if (onSourceMapChunk instanceof ThrownJsPrinterErrorError) return onSourceMapChunk;
    }
  }
  printer.writer.done();
  return printer.writer.writerTraitSlice().length;
}

export function printJson(
  writer: Pinned<Writer>,
  expr: Expr,
  source: Pinned<Source>,
  opts: PrintJsonOptions,
): usize | ThrownJsPrinterErrorError {
  // NewPrinter(ascii_only=false, Writer, is_bun_platform=false, is_json=true, generate_source_map=false)
  // The printer only needs default-empty `import_records` and `symbols` for
  // the no-op renamer; construct them directly without an `Ast`.
  const symbols = pinned(AstSymbolMap.initList(vecOf([new Vec<Pinned<AstSymbol>>()])));
  const fullOpts = pinned(
    new Options(
      /* bundling */ false,
      /* toCommonjsRef */ REF_NONE,
      /* toEsmRef */ REF_NONE,
      /* modulePreloadRef */ REF_NONE,
      /* requireRef */ null,
      /* importMetaRef */ REF_NONE,
      /* hmrRef */ REF_NONE,
      opts.indent,
      /* sourceMapHandler */ null,
      /* internalSourceMap */ false,
      Target.Browser,
      /* moduleInfo */ null,
      /* inputFilesForDevServer */ null,
      /* commonjsNamedExports */ null,
      /* commonjsNamedExportsDeoptimized */ false,
      /* commonjsModuleExportsAssignedDeoptimized */ false,
      /* commonjsNamedExportsRef */ REF_NONE,
      /* commonjsModuleRef */ REF_NONE,
      opts.minifyWhitespace,
      /* minifyIdentifiers */ false,
      /* minifySyntax */ false,
      /* printDceAnnotations */ true,
      /* codeCoverage */ false,
      /* inlineRequireAndImportErrors */ true,
      /* hasRunSymbolRenamer */ false,
      /* requireOrImportMetaSource */ null,
      ModuleType.Unknown,
      /* moduleType */ BundleEnumsFormat.Esm,
      /* tsEnums */ null,
      /* importMemberBindings */ null,
      /* hasDynamicImportItems */ false,
      /* hasDeferredRequires */ false,
      /* lineOffsetTables */ null,
      opts.mangledProps,
    ),
  );
  // ast.import_records.slice()
  // undefined
  const printer = pinned(
    Printer.init(writer, [], fullOpts, Renamer.noOp(symbols, source), pinned(NewBuilder.default()), false, false, true),
  );
  printer.binaryExpressionStack.become(new Records<BinaryExpressionVisitor>());
  printer.printExpr(expr, Level.Lowest, 0);
  const result = printer.checkStackOverflow();
  if (result instanceof ThrownJsPrinterErrorError) return result;
  printer.writer.writerTraitDone();
  return printer.writer.writerTraitSlice().length;
}

/** What printing a file's statements into a chunk reads from the file's AST. */
export class BundledAstView implements Value {
  constructor(
    readonly approximateNewlineCount: usize,
    readonly hasLazyExport: boolean,
    readonly hasTopLevelAwait: boolean,
    readonly exportsKind: ExportsKind,
    readonly namedExports: Pinned<StringArrayHashMap<NamedExport>>,
    readonly exportStarImportRecords: Lasting<u32[]>,
  ) {}
}

export function print(
  target: Target,
  ast: BundledAstView,
  source: Pinned<Source>,
  opts: Pinned<Options>,
  importRecords: Lasting<Pinned<ImportRecord>[]>,
  parts: Lasting<Pinned<Part>[]>,
  renamer: Renamer,
): PrintResult {
  // Pre-size the output buffer ~proportional to the source so the per-token
  // appends below don't repeatedly grow+memmove the backing `Vec`.
  const bufferWriter = pinned(BufferWriter.init());
  const bufferPrinter = pinned(Writer.init(bufferWriter));
  return printWithWriter(bufferPrinter, target, ast, source, opts, importRecords, parts, renamer, false);
}

export function printWithWriter<GENERATE_SOURCE_MAPS extends Exact<boolean>>(
  writer: Pinned<Writer>,
  target: Target,
  ast: BundledAstView,
  source: Pinned<Source>,
  opts: Pinned<Options>,
  importRecords: Lasting<Pinned<ImportRecord>[]>,
  parts: Lasting<Pinned<Part>[]>,
  renamer: Renamer,
  generateSourceMaps: GENERATE_SOURCE_MAPS,
): PrintResult {
  if (targetIsBun(target))
    return printWithWriterAndPlatform(writer, ast, source, opts, importRecords, parts, renamer, true, generateSourceMaps);
  return printWithWriterAndPlatform(writer, ast, source, opts, importRecords, parts, renamer, false, generateSourceMaps);
}

/** The real one */
function printWithWriterAndPlatform<IS_BUN_PLATFORM extends Exact<boolean>, GENERATE_SOURCE_MAPS extends Exact<boolean>>(
  writer: Pinned<Writer>,
  ast: BundledAstView,
  source: Pinned<Source>,
  opts: Pinned<Options>,
  importRecords: Lasting<Pinned<ImportRecord>[]>,
  parts: Lasting<Pinned<Part>[]>,
  renamer: Renamer,
  isBunPlatform: IS_BUN_PLATFORM,
  generateSourceMaps: GENERATE_SOURCE_MAPS,
): PrintResult {
  lendRoom(writer.ctx.buffer.list);
  // See `print_ast`: pre-size the output buffer to avoid grow+memmove churn.
  writer.reserveU64(u64(source.getContents().length));
  const moduleType = opts.moduleType;
  const sourceMapBuilder = pinned(
    getSourceMapBuilder(generateSourceMapEagerIf(generateSourceMaps), opts, source, ast.approximateNewlineCount, isBunPlatform),
  );
  const printer = pinned(Printer.init(writer, importRecords, opts, renamer, sourceMapBuilder, isBunPlatform, generateSourceMaps, false));
  printer.wasLazyExport = ast.hasLazyExport;
  // `Printer::init` already moved `opts.module_info` (it's a field of
  // `Options`); `printer.module_info` was set to `None` by `init`, so take
  // it back out of `printer.options`.
  if (isBunPlatform) {
    const old = printer.options.moduleInfo;
    printer.options.moduleInfo = null;
    printer.moduleInfo = old;
  }
  printer.binaryExpressionStack.become(new Records<BinaryExpressionVisitor>());
  // `Index::is_runtime` ⇔ `index.value == 0`.
  if (moduleType === BundleEnumsFormat.InternalBakeDev && source.index !== 0) {
    printer.printDevServerModule(source, ast, parts[0]);
  } else {
    // The IIFE wrapper is done in `postProcessJSChunk`, so we just manually
    // trigger an indent.
    if (moduleType === BundleEnumsFormat.Iife) printer.indent();
    for (const part of parts) {
      for (const stmt of sliceOf(part.stmts)) {
        const result = printer.printStmt(stmt);
        if (result instanceof ThrownJsPrinterErrorError) {
          const err = result.error;
          return { kind: PrintResultKind.Err, value: err };
        }
        printer.printSemicolonIfNeeded();
      }
    }
  }
  const result = printer.checkStackOverflow();
  if (result instanceof ThrownJsPrinterErrorError) {
    const err = result.error;
    return { kind: PrintResultKind.Err, value: err };
  }
  printer.writer.writerTraitDone();
  // `slice()` exposes the written buffer.
  const written = printer.writer.writerTraitSlice();
  let sourceMap: Pinned<Chunk> | null;
  if (generateSourceMaps) {
    if (written.length === 0 || printer.sourceMapBuilder.sourceMap.shouldIgnore()) {
      // Drop handles cleanup
      sourceMap = null;
    } else {
      const chunk = pinned(printer.sourceMapBuilder.generateChunk(written));
      sourceMap = chunk;
    }
  } else {
    sourceMap = null;
  }
  const buffer = pinned(printer.writer.writerTraitTakeBuffer());
  const buffer2 = pinned(buffer.takeSlice());
  return { kind: PrintResultKind.Result, value: new PrintResultSuccess(takeRoomBack(buffer2), sourceMap) };
}

/**
 * Serializes ModuleInfo (its own string table, then its body) to an owned
 * byte slice. Returns `None` on failure.
 */
export function serializeModuleInfo(moduleInfo: Pinned<ModuleInfo> | null): Bytes | null {
  if (moduleInfo === null) return null;
  if (!moduleInfo.finalized) {
    if (moduleInfo.finalize() === null) return null;
  }
  const deserialized = pinned(moduleInfo.asDeserialized());
  const buf = pinned(new Buf());
  if (deserialized.serialize(buf) === null) return null;
  return buf.bytes();
}

/**
 * Serializes only ModuleInfo's body, with its strings referenced through
 * `table_ids` (from `ModuleInfoSlotTableBuilder::intern_all`) into a table of
 * `table_count` strings that is stored once for many modules.
 */
export function serializeModuleInfoBody(mi: Pinned<ModuleInfo>, tableCount: u32, tableIds: Lasting<u32[]>): Bytes {
  const buf = pinned(new Buf());
  mi.asDeserialized().serializeBody(buf, tableCount, id => tableIds[id])!;
  return buf.bytes();
}

export function printAst_FalseTrue2(
  writer: Pinned<Writer>,
  tree: Pinned<Ast>,
  symbols: Pinned<AstSymbolMap>,
  source: Pinned<Source>,
  opts: Pinned<Options>,
): usize | ThrownJsPrinterErrorError {
  "use inline";
  return printAst<false, true>(writer, tree, symbols, source, opts, false, true);
}

export function printAst_FalseFalse2(
  writer: Pinned<Writer>,
  tree: Pinned<Ast>,
  symbols: Pinned<AstSymbolMap>,
  source: Pinned<Source>,
  opts: Pinned<Options>,
): usize | ThrownJsPrinterErrorError {
  "use inline";
  return printAst<false, false>(writer, tree, symbols, source, opts, false, false);
}
