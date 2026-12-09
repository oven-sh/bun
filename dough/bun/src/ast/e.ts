"use on demand";
import { Buf, bytesOf32, bytesOf64, listed, orderOfBytes, twoBytes, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, holdsFor, unreachable } from "../../rust/core.ts";
import { numberIsInfinite, numberIsSignNegative, numberMax, numberMin, usizeOfFloat } from "../../rust/formatting.ts";
import { i64OfFloat, unsignedAbsI64, usizeOf } from "../../rust/integers.ts";
import { type Aim, Ptr, aim, aimed, boxed, storedAll } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { Vec, isSameList, pinned, roomy } from "../../rust/vec.ts";
import { bitOf, bitsOf, ch, floatOf, int, letters, load16, rawEquals, store16, subarray, u64 } from "dough";
import {
  Expr,
  ExprDataKind as DataKind,
  FnBody,
  FormatDouble,
  INIT_TABLE,
  Property as AstGProperty,
  PropertyKind,
  Query,
  ThrownToUTF16Error,
  WRITE_TO_HASHER_TABLE,
  WRITE_TO_HASHER_TABLE_4,
  dataAsEString,
  dataEString,
  dataEStringMut,
  eqlComptimeUtf16,
  firstNonAscii,
  handleOom_VecU16ToUTF16Error,
  immutableLastIndexOfChar,
  isAllAscii,
  order,
  orderT,
  storeRefAsPtr,
  storeRefFromBump,
  storeRefGet,
  storeRefGet2,
  storeStrEq_267,
  toUtf16AllocForReal,
  toUtf8Alloc,
  utf16EqlString,
} from "../ahead.ts";
import type { Data } from "./expr.ts";
import type { Arg, Fn } from "./g.ts";
import {
  type AstRef,
  LOC_EMPTY,
  type Loc,
  PROPERTY_NONE,
  Property as AstProperty,
  refSetUserBit,
  refUserBit,
  refWithUserBit,
  refWithoutUserBits,
} from "./index.ts";
import { Loader, loaderFromString } from "./loader.ts";
import type { OptionalChain } from "./nodes.ts";
import type { Code } from "./op.ts";
import { MetadataKind } from "./ts.ts";
import { astAllocVec, bufPrint } from "../bun-alloc/index.ts";
import { babyVecIntoBumpSlice_U8 } from "../bun-alloc/mimalloc-arena.ts";
import { isIdentifier, isIdentifierUtf16 } from "../bun-core/string/identifier.ts";
import { update } from "../bun-core/util.ts";
import { sortSliceBy } from "../collections/index-sort.ts";
import { vecAppend, vecAppend2, vecInitCapacity, vecLenU32, vecSlice, vecSliceMut } from "../collections/vec-ext.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { alloc, allocSliceCopy, allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { initUtf16, len, slice16 } from "../model/ast/e.ts";
import { append } from "../model/ast/expr/data.ts";
import { type Wyhash, hash } from "../wyhash/index.ts";

const DOUBLE_DIGIT: Lasting<Bytes[]> = [
  letters("0"),
  letters("1"),
  letters("2"),
  letters("3"),
  letters("4"),
  letters("5"),
  letters("6"),
  letters("7"),
  letters("8"),
  letters("9"),
  letters("10"),
  letters("11"),
  letters("12"),
  letters("13"),
  letters("14"),
  letters("15"),
  letters("16"),
  letters("17"),
  letters("18"),
  letters("19"),
  letters("20"),
  letters("21"),
  letters("22"),
  letters("23"),
  letters("24"),
  letters("25"),
  letters("26"),
  letters("27"),
  letters("28"),
  letters("29"),
  letters("30"),
  letters("31"),
  letters("32"),
  letters("33"),
  letters("34"),
  letters("35"),
  letters("36"),
  letters("37"),
  letters("38"),
  letters("39"),
  letters("40"),
  letters("41"),
  letters("42"),
  letters("43"),
  letters("44"),
  letters("45"),
  letters("46"),
  letters("47"),
  letters("48"),
  letters("49"),
  letters("50"),
  letters("51"),
  letters("52"),
  letters("53"),
  letters("54"),
  letters("55"),
  letters("56"),
  letters("57"),
  letters("58"),
  letters("59"),
  letters("60"),
  letters("61"),
  letters("62"),
  letters("63"),
  letters("64"),
  letters("65"),
  letters("66"),
  letters("67"),
  letters("68"),
  letters("69"),
  letters("70"),
  letters("71"),
  letters("72"),
  letters("73"),
  letters("74"),
  letters("75"),
  letters("76"),
  letters("77"),
  letters("78"),
  letters("79"),
  letters("80"),
  letters("81"),
  letters("82"),
  letters("83"),
  letters("84"),
  letters("85"),
  letters("86"),
  letters("87"),
  letters("88"),
  letters("89"),
  letters("90"),
  letters("91"),
  letters("92"),
  letters("93"),
  letters("94"),
  letters("95"),
  letters("96"),
  letters("97"),
  letters("98"),
  letters("99"),
  letters("100"),
];

const DOUBLE_DIGIT_AT_HAND: Inline<Lasting<Bytes[]>, 101> = DOUBLE_DIGIT.slice();

const NEG_DOUBLE_DIGIT: Lasting<Bytes[]> = [
  letters("-0"),
  letters("-1"),
  letters("-2"),
  letters("-3"),
  letters("-4"),
  letters("-5"),
  letters("-6"),
  letters("-7"),
  letters("-8"),
  letters("-9"),
  letters("-10"),
  letters("-11"),
  letters("-12"),
  letters("-13"),
  letters("-14"),
  letters("-15"),
  letters("-16"),
  letters("-17"),
  letters("-18"),
  letters("-19"),
  letters("-20"),
  letters("-21"),
  letters("-22"),
  letters("-23"),
  letters("-24"),
  letters("-25"),
  letters("-26"),
  letters("-27"),
  letters("-28"),
  letters("-29"),
  letters("-30"),
  letters("-31"),
  letters("-32"),
  letters("-33"),
  letters("-34"),
  letters("-35"),
  letters("-36"),
  letters("-37"),
  letters("-38"),
  letters("-39"),
  letters("-40"),
  letters("-41"),
  letters("-42"),
  letters("-43"),
  letters("-44"),
  letters("-45"),
  letters("-46"),
  letters("-47"),
  letters("-48"),
  letters("-49"),
  letters("-50"),
  letters("-51"),
  letters("-52"),
  letters("-53"),
  letters("-54"),
  letters("-55"),
  letters("-56"),
  letters("-57"),
  letters("-58"),
  letters("-59"),
  letters("-60"),
  letters("-61"),
  letters("-62"),
  letters("-63"),
  letters("-64"),
  letters("-65"),
  letters("-66"),
  letters("-67"),
  letters("-68"),
  letters("-69"),
  letters("-70"),
  letters("-71"),
  letters("-72"),
  letters("-73"),
  letters("-74"),
  letters("-75"),
  letters("-76"),
  letters("-77"),
  letters("-78"),
  letters("-79"),
  letters("-80"),
  letters("-81"),
  letters("-82"),
  letters("-83"),
  letters("-84"),
  letters("-85"),
  letters("-86"),
  letters("-87"),
  letters("-88"),
  letters("-89"),
  letters("-90"),
  letters("-91"),
  letters("-92"),
  letters("-93"),
  letters("-94"),
  letters("-95"),
  letters("-96"),
  letters("-97"),
  letters("-98"),
  letters("-99"),
  letters("-100"),
];

const NEG_DOUBLE_DIGIT_AT_HAND: Inline<Lasting<Bytes[]>, 101> = NEG_DOUBLE_DIGIT.slice();

export class ToLeftOfBinary extends Ptr<Expr> {
  constructor(private readonly it: Pinned<Binary>) {
    super();
  }

  get(): Expr {
    return this.it.left;
  }

  set(x: Expr): void {
    this.it.left = x;
  }
}

class ToNextOfRope extends Ptr<Pinned<Rope> | null> {
  constructor(private readonly it: Pinned<Rope>) {
    super();
  }

  get(): Pinned<Rope> | null {
    return this.it.next;
  }

  set(x: Pinned<Rope> | null): void {
    this.it.next = x;
  }
}

export class ToRightOfBinary extends Ptr<Expr> {
  constructor(private readonly it: Pinned<Binary>) {
    super();
  }

  get(): Expr {
    return this.it.right;
  }

  set(x: Expr): void {
    this.it.right = x;
  }
}

export class ToTargetOfCall extends Ptr<Expr> {
  constructor(private readonly it: Pinned<Call>) {
    super();
  }

  get(): Expr {
    return this.it.target;
  }

  set(x: Expr): void {
    this.it.target = x;
  }
}

export class ToTargetOfDot extends Ptr<Expr> {
  constructor(private readonly it: Pinned<Dot>) {
    super();
  }

  get(): Expr {
    return this.it.target;
  }

  set(x: Expr): void {
    this.it.target = x;
  }
}

export class ToValueOfAwait extends Ptr<Expr> {
  constructor(private readonly it: Pinned<Await>) {
    super();
  }

  get(): Expr {
    return this.it.value;
  }

  set(x: Expr): void {
    this.it.value = x;
  }
}

const WRITE_TO_HASHER_TABLE_2: Bytes = listed([3]);
const WRITE_TO_HASHER_TABLE_3: Bytes = listed([4]);

function usizeFromF64(self: number): usize {
  return usizeOfFloat(self);
}

function usizeMAXASF64(): number {
  return MAX_AS_F64;
}

export type UnaryFlags = u8;

/**
 * This represents an internal property name that can be mangled. The symbol
 * referenced by this expression should be a "SymbolMangledProp" symbol.
 */
export class NameOfSymbol implements Value {
  constructor(
    readonly ref_: AstRef,
    /**
     * If true, a preceding comment contains "@__KEY__"
     *
     * Currently not used
     */
    readonly hasPropertyKeyComment: boolean,
  ) {}

  intoDataStore(): Data {
    "use inline";
    const box = boxed(this);
    return { kind: DataKind.ENameOfSymbol, value: box };
  }
}

export class EArray {
  readonly serial: Inline<Lasting<usize[]>, 1> = [0];

  constructor(
    readonly items: Inline<Pinned<Vec<Expr>>>,
    public commaAfterSpread: Loc,
    public isSingleLine: boolean,
    public isParenthesized: boolean,
    public wasOriginallyMacro: boolean,
    public closeBracketLoc: Loc,
  ) {}

  become(other: EArray): void {
    this.items.become(other.items);
    this.commaAfterSpread = other.commaAfterSpread;
    this.isSingleLine = other.isSingleLine;
    this.isParenthesized = other.isParenthesized;
    this.wasOriginallyMacro = other.wasOriginallyMacro;
    this.closeBracketLoc = other.closeBracketLoc;
  }

  static default(): EArray {
    "use inline";
    return new EArray(
      /* items */ astAllocVec<Expr>(),
      /* commaAfterSpread */ LOC_EMPTY,
      /* isSingleLine */ false,
      /* isParenthesized */ false,
      /* wasOriginallyMacro */ false,
      /* closeBracketLoc */ LOC_EMPTY,
    );
  }

  /**
   * `Vec.append` uses the global arena; `_bump` is kept
   * for call-site shape parity and the eventual bump-arena Vec.
   */
  push(expr: Expr): void {
    vecAppend(this.items, expr);
  }

  slice(): Lasting<Expr[]> {
    return vecSlice<Vec<Expr>, Expr>(this.items);
  }

  inlineSpreadOfArrayLiterals(estimatedCount: usize): Vec<Expr> {
    // This over-allocates a little but it's fine
    // `Expr.data` is an enum (validity invariant), so an
    // expand-to-capacity + index-walk pattern would form `&mut [Expr]`
    // over invalid bit patterns. Push into reserved capacity instead —
    // same allocation profile (one upfront `withCapacity`), no uninit.
    const out = pinned(vecInitCapacity<Expr>(estimatedCount + vecLenU32(this.items)));
    const itemsLen = vecLenU32(this.items);
    for (let idx = 0; idx < itemsLen; idx++) {
      const item = vecSlice<Vec<Expr>, Expr>(this.items)[idx];
      const data = item.data;
      if (data.kind === DataKind.ESpread) {
        const val = data.value;
        // non-arrays are kept in
        const data2 = storeRefAsPtr<Pinned<Spread>>(val)!.value.data;
        if (data2.kind === DataKind.EArray) {
          const inner = data2.value;
          for (const innerItem of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(inner)!.items)) {
            if (innerItem.data.kind === DataKind.EMissing) out.push(Expr.init(new Undefined(), innerItem.loc, ownIntoDataStore));
            else out.push(innerItem);
          }
          // skip empty arrays
          // don't include the inlined spread.
          continue;
        }
      }
      out.push(item);
    }
    return out.moved();
  }

  /** Assumes each item in the array is a string */
  alphabetizeStrings(): void {
    sortSliceBy(vecSliceMut(this.items), arraySorterIsLessThan);
  }

  intoDataStore(): Data {
    return { kind: DataKind.EArray, value: append<EArray>(this) };
  }
}

export function internalBitFlagsDefault(): u8 {
  return 0;
}

export const enum JSXSpecialProp {
  /** old react transform used this as a prop */
  UnderscoreSelf,
  UnderscoreSource,
  Key,
  Ref,
  Any,
}

const VALUES_JSX_SPECIAL_PROP_MAP: [JSXSpecialProp, JSXSpecialProp, JSXSpecialProp, JSXSpecialProp] = [
  JSXSpecialProp.Key,
  JSXSpecialProp.Ref,
  JSXSpecialProp.UnderscoreSelf,
  JSXSpecialProp.UnderscoreSource,
];

function jsxspecialpropmapGet(key: Bytes): JSXSpecialProp | null {
  const all: Lasting<JSXSpecialProp[]> = [
    VALUES_JSX_SPECIAL_PROP_MAP[0],
    VALUES_JSX_SPECIAL_PROP_MAP[1],
    VALUES_JSX_SPECIAL_PROP_MAP[2],
    VALUES_JSX_SPECIAL_PROP_MAP[3],
  ];
  const at = jsxspecialpropmapKeyIndex(key);
  return at < 4 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function jsxspecialpropmapKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 3:
      if (isText(key, "key")) return 0;
      if (isText(key, "ref")) return 1;
      return 0xffffffff;
    case 6:
      if (isText(key, "__self")) return 2;
      return 0xffffffff;
    case 8:
      if (isText(key, "__source")) return 3;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

export class Unary implements Value {
  constructor(
    readonly op: Code,
    public value: Expr,
    public flags: UnaryFlags,
  ) {}

  intoDataStore(this: Pinned<Unary>): Data {
    return { kind: DataKind.EUnary, value: append<Pinned<Unary>>(this) };
  }
}

export class Binary implements Value {
  constructor(
    public left: Expr,
    public right: Expr,
    public op: Code,
  ) {}

  intoDataStore(this: Pinned<Binary>): Data {
    return { kind: DataKind.EBinary, value: append<Pinned<Binary>>(this) };
  }
}

export class Null implements Value {
  intoDataStore(): Data {
    return { kind: DataKind.ENull, value: this };
  }
}

export class Undefined implements Value {
  static default(): Undefined {
    return Undefined.default2();
  }

  static default2(): Undefined {
    return new Undefined();
  }

  intoDataStore(): Data {
    return { kind: DataKind.EUndefined, value: this };
  }
}

export class Missing implements Value {
  intoDataStore(): Data {
    return { kind: DataKind.EMissing, value: this };
  }
}

export class This implements Value {
  intoDataStore(): Data {
    return { kind: DataKind.EThis, value: this };
  }
}

export class Super implements Value {
  intoDataStore(): Data {
    return { kind: DataKind.ESuper, value: this };
  }
}

export class ImportMeta implements Value {
  intoDataStore(): Data {
    return { kind: DataKind.EImportMeta, value: this };
  }
}

export class New implements Value {
  constructor(
    public target: Expr,
    readonly args: Inline<Pinned<Vec<Expr>>>,
    /**
     * True if there is a comment containing "@__PURE__" or "#__PURE__" preceding
     * this call expression. See the comment inside ECall for more details.
     */
    public canBeUnwrappedIfUnused: CallUnwrap,
    readonly closeParensLoc: Loc,
    /** `return new Error()` is not a tail call. `return Error()` is one, and it drops the frame of the function. */
    public isInTailPosition: boolean,
  ) {}

  intoDataStore(this: Pinned<New>): Data {
    return { kind: DataKind.ENew, value: append<Pinned<New>>(this) };
  }
}

export const enum SpecialKind {
  /** emits `exports` or `module.exports` depending on `commonjsNamedExportsDeoptimized` */
  ModuleExports,
  /** `import.meta.hot` */
  HotEnabled,
  /** Acts as .e_undefined, but allows property accesses to the rest of the HMR API. */
  HotDisabled,
  /** `import.meta.hot.data` when HMR is enabled. Not reachable when it is disabled. */
  HotData,
  /** `import.meta.hot.accept` when HMR is enabled. Truthy. */
  HotAccept,
  /**
   * Converted from `hot_accept` by the parser's import.meta.hot.accept
   * handling when passed strings. Printed as `hmr.acceptSpecifiers`
   */
  HotAcceptVisited,
  /**
   * Prints the resolved specifier string for an import record
   * (an `ImportRecord` index).
   */
  ResolvedSpecifierString,
}
export type Special =
  | { readonly kind: SpecialKind.ModuleExports }
  | { readonly kind: SpecialKind.HotEnabled }
  | { readonly kind: SpecialKind.HotDisabled }
  | { readonly kind: SpecialKind.HotData }
  | { readonly kind: SpecialKind.HotAccept }
  | { readonly kind: SpecialKind.HotAcceptVisited }
  | { readonly kind: SpecialKind.ResolvedSpecifierString; readonly value: u32 };

export class Call implements Value {
  constructor(
    public target: Expr,
    readonly args: Inline<Pinned<Vec<Expr>>>,
    public optionalChain: OptionalChain | null,
    public kind: CallKind,
    readonly closeParenLoc: Loc,
    /**
     * True if there is a comment containing "@__PURE__" or "#__PURE__" preceding
     * this call expression. This is an annotation used for tree shaking, and
     * means that the call can be removed if it's unused. It does not mean the
     * call is pure (e.g. it may still return something different if called twice).
     *
     * Note that the arguments are not considered to be part of the call. If the
     * call itself is removed due to this annotation, the arguments must remain
     * if they have side effects.
     */
    public canBeUnwrappedIfUnused: CallUnwrap,
    /** Used when printing to generate the source prop on the fly */
    readonly wasJsxElement: boolean,
  ) {}

  intoDataStore(this: Pinned<Call>): Data {
    return { kind: DataKind.ECall, value: append<Pinned<Call>>(this) };
  }

  intoDataAlloc(this: Pinned<Call>): Data {
    "use inline";
    return { kind: DataKind.ECall, value: storeRefFromBump<Pinned<Call>>(alloc(this)) };
  }
}

/** How the target of a call, or the tag of a template, was written. */
export const enum CallKind {
  /** "a.b()", or generated code: the callee means what it looks like. */
  AsPrinted,
  /** "a()", "(0, a.b)()" */
  Plain,
  /** "eval()" */
  DirectEval,
}

export function callKindOf(callee: Expr): CallKind {
  "use inline";
  if (callee.hasValueForThisInCall()) return CallKind.AsPrinted;
  return CallKind.Plain;
}

export const enum CallUnwrap {
  Never,
  IfUnused,
  IfUnusedAndToStringSafe,
}

export class Dot implements Value {
  constructor(
    public target: Expr,
    public name: Bytes,
    readonly nameLoc: Loc,
    public optionalChain: OptionalChain | null,
    /**
     * If true, this property access is known to be free of side-effects. That
     * means it can be removed if the resulting value isn't used.
     */
    public canBeRemovedIfUnused: boolean,
    /**
     * If true, this property access is a function that, when called, can be
     * unwrapped if the resulting value is unused. Unwrapping means discarding
     * the call target but keeping any arguments with side effects.
     */
    public callCanBeUnwrappedIfUnused: CallUnwrap,
    /**
     * `target` is an `EImportIdentifier` and this read was counted in
     * `Part.importSymbolPropertyUses` instead of as a use of the import,
     * so the linker may bind it straight to the export it names
     * (`LinkerGraph.importMemberBindings`).
     */
    public isImportPropertyUse: boolean,
  ) {}

  intoDataStore(this: Pinned<Dot>): Data {
    return { kind: DataKind.EDot, value: append<Pinned<Dot>>(this) };
  }

  intoDataAlloc(this: Pinned<Dot>): Data {
    "use inline";
    return { kind: DataKind.EDot, value: storeRefFromBump<Pinned<Dot>>(alloc(this)) };
  }
}

export class Index implements Value {
  constructor(
    public index: Expr,
    public target: Expr,
    public optionalChain: OptionalChain | null,
    /** See `Dot.isImportPropertyUse`. */
    public isImportPropertyUse: boolean,
  ) {}

  intoDataStore(this: Pinned<Index>): Data {
    return { kind: DataKind.EIndex, value: append<Pinned<Index>>(this) };
  }
}

export class Arrow implements Value {
  constructor(
    public args: Lasting<Pinned<Arg>[]>,
    public body: FnBody,
    public isAsync: boolean,
    public hasRestArg: boolean,
    /** Use shorthand if true and "Body" is a single return statement */
    public preferExpr: boolean,
    /** See `flags::Function.HasReactHooksSuppression`. */
    readonly hasReactHooksSuppression: boolean,
  ) {}

  static NOOPRETURNUNDEFINED(): Pinned<Arrow> {
    return new Arrow(
      /* args */ [],
      new FnBody(LOC_EMPTY, []),
      /* isAsync */ false,
      /* hasRestArg */ false,
      /* preferExpr */ false,
      /* hasReactHooksSuppression */ false,
    );
  }

  intoDataStore(this: Pinned<Arrow>): Data {
    return { kind: DataKind.EArrow, value: append<Pinned<Arrow>>(this) };
  }

  intoDataAlloc(this: Pinned<Arrow>): Data {
    "use inline";
    return { kind: DataKind.EArrow, value: storeRefFromBump<Pinned<Arrow>>(alloc(this)) };
  }
}

export class EFunction implements Value {
  constructor(readonly func: Inline<Pinned<Fn>>) {}

  intoDataStore(this: Pinned<EFunction>): Data {
    return { kind: DataKind.EFunction, value: append<Pinned<EFunction>>(this) };
  }
}

/**
 * 8-byte identifier expression payload. The three side-effect flags are packed
 * into `Ref`'s user-bit lane (bits 28..31, masked out of `Ref` identity) so
 * this — the most common `expr::Data` variant — fits in a single word, which
 * is what pulls `expr::Data` down to 16 bytes / `Expr` to 24 (vs. 16B with
 * padding for discrete bools).
 *
 * `ref_` remains a public field so the ~100 existing `id.ref_` /
 * `Identifier { ref_, ..Default::default() }` sites stay untouched; flag
 * access goes through the accessor methods below.
 *
 * **Hazard:** assigning a fresh `Ref` to `ref_` *clears the flags*. This is
 * fine for `visitExpr`'s `eIdentifier` (sets `ref_` first then re-derives
 * the flags), but any `id.ref_ = new_ref` site that expects the
 * flags to survive must instead write
 * `id.ref_ = new_ref.with_user_bits_from(id.ref_)` — see `handleIdentifier`.
 */
export type Identifier = u64;

export function identifierInit(ref_: AstRef): Identifier {
  return ref_;
}

/**
 * If we're inside a "with" statement, this identifier may be a property
 * access. In that case it would be incorrect to remove this identifier since
 * the property access may be a getter or setter with side effects.
 */
export function identifierMustKeepDueToWithStmt(self: Identifier): boolean {
  return refUserBit(self, 0);
}

export function identifierSetMustKeepDueToWithStmt(self: Ref<Identifier>, v: boolean): void {
  refSetUserBit(self, 0, v);
}

/**
 * If true, this identifier is known to not have a side effect (i.e. to not
 * throw an exception) when referenced. If false, this identifier may or may
 * not have side effects when referenced. This is used to allow the removal
 * of known globals such as "Object" if they aren't used.
 */
export function identifierCanBeRemovedIfUnused(self: Identifier): boolean {
  return refUserBit(self, 1);
}

export function identifierSetCanBeRemovedIfUnused(self: Ref<Identifier>, v: boolean): void {
  refSetUserBit(self, 1, v);
}

/**
 * If true, this identifier represents a function that, when called, can be
 * unwrapped if the resulting value is unused. Unwrapping means discarding
 * the call target but keeping any arguments with side effects.
 */
export function identifierCallCanBeUnwrappedIfUnused(self: Identifier): boolean {
  return refUserBit(self, 2);
}

export function identifierSetCallCanBeUnwrappedIfUnused(self: Ref<Identifier>, v: boolean): void {
  refSetUserBit(self, 2, v);
}

export function identifierWithMustKeepDueToWithStmt(self: Identifier, v: boolean): Identifier {
  "use inline";
  return refWithUserBit(self, 0, v);
}

export function identifierWithCanBeRemovedIfUnused(self: Identifier, v: boolean): Identifier {
  "use inline";
  return refWithUserBit(self, 1, v);
}

export function identifierWithCallCanBeUnwrappedIfUnused(self: Identifier, v: boolean): Identifier {
  "use inline";
  return refWithUserBit(self, 2, v);
}

/**
 * Similarly the expression "delete (0, x)" must not become "delete x"
 * because that syntax is invalid in strict mode. We also need to make sure
 * we don't accidentally change the return value:
 *
 * ```text
 * Returns false:
 *   "var a; delete (a)"
 *   "var a = Object.freeze({b: 1}); delete (a.b)"
 *   "var a = Object.freeze({b: 1}); delete (a?.b)"
 *   "var a = Object.freeze({b: 1}); delete (a['b'])"
 *   "var a = Object.freeze({b: 1}); delete (a?.['b'])"
 *
 * Returns true:
 *   "var a; delete (0, a)"
 *   "var a = Object.freeze({b: 1}); delete (true && a.b)"
 *   "var a = Object.freeze({b: 1}); delete (false || a?.b)"
 *   "var a = Object.freeze({b: 1}); delete (null ?? a?.['b'])"
 *   "var a = Object.freeze({b: 1}); delete (true ? a['b'] : a['b'])"
 * ```
 */
export const UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS: UnaryFlags = 1 << 1;

/**
 * The expression "typeof (0, x)" must not become "typeof x" if "x"
 * is unbound because that could suppress a ReferenceError from "x".
 *
 * Also if we know a typeof operator was originally an identifier, then
 * we know that this typeof operator always has no side effects (even if
 * we consider the identifier by itself to have a side effect).
 *
 * Note that there *is* actually a case where "typeof x" can throw an error:
 * when "x" is being referenced inside of its TDZ (temporal dead zone). TDZ
 * checks are not yet handled correctly by Bun, so this possibility is
 * currently ignored.
 */
export const UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER: UnaryFlags = 1 << 0;

/**
 * This is similar to an `Identifier` but it represents a reference to an ES6
 * import item.
 *
 * Depending on how the code is linked, the file containing this EImportIdentifier
 * may or may not be in the same module group as the file it was imported from.
 *
 * If it's the same module group than we can just merge the import item symbol
 * with the corresponding symbol that was imported, effectively renaming them
 * to be the same thing and statically binding them together.
 *
 * But if it's a different module group, then the import must be dynamically
 * evaluated using a property access off the corresponding namespace symbol,
 * which represents the result of a require() call.
 *
 * It's stored as a separate type so it's not easy to confuse with a plain
 * identifier. For example, it'd be bad if code trying to convert "{x: x}" into
 * "{x}" shorthand syntax wasn't aware that the "x" in this case is actually
 * "{x: importedNamespace.x}". This separate type forces code to opt-in to
 * doing this instead of opt-out.
 * 8-byte import-identifier payload — `wasOriginallyIdentifier` rides in
 * `Ref` user bit 0 (see `Identifier` doc for the packing rationale).
 */
export type ImportIdentifier = u64;

export function newImportIdentifier(ref_: AstRef, wasOriginallyIdentifier: boolean): ImportIdentifier {
  "use inline";
  // Strip any incoming user bits (the caller may pass an
  // `E.Identifier.ref_` carrying its own flags in bits 1/2) before
  // applying ours, so foreign flags can't leak into this node.
  return refWithUserBit(refWithoutUserBits(ref_), 0, wasOriginallyIdentifier);
}

/**
 * If true, this was originally an identifier expression such as "foo". If
 * false, this could potentially have been a member access expression such
 * as "ns.foo" off of an imported namespace object.
 */
export function importIdentifierWasOriginallyIdentifier(self: ImportIdentifier): boolean {
  return refUserBit(self, 0);
}

/**
 * This is a dot expression on exports, such as `exports.<ref>`. It is given
 * it's own AST node to allow CommonJS unwrapping, in which this can just be
 * the identifier in the Ref
 * 8-byte CJS-export-identifier payload — `base` rides in `Ref` user bit 0
 * (`Exports` = 0, `ModuleDotExports` = 1; see `Identifier` doc for packing
 * rationale).
 */
export type CommonJSExportIdentifier = u64;

export function newCommonJSExportIdentifier(ref_: AstRef, base: CommonJSExportIdentifierBase): CommonJSExportIdentifier {
  "use inline";
  // Strip any incoming user bits before applying ours — see
  // `ImportIdentifier.new`.
  return refWithUserBit(refWithoutUserBits(ref_), 0, base === CommonJSExportIdentifierBase.ModuleDotExports);
}

export function commonJSExportIdentifierBase(self: CommonJSExportIdentifier): CommonJSExportIdentifierBase {
  "use inline";
  if (refUserBit(self, 0)) return CommonJSExportIdentifierBase.ModuleDotExports;
  return CommonJSExportIdentifierBase.Exports;
}

/**
 * The original variant of the dot expression must be known so that in the case that we
 * - fail to convert this to ESM
 * - ALSO see an assignment to `module.exports` (commonjs_module_exports_assigned_deoptimized)
 * It must be known if `exports` or `module.exports` was written in source
 * code, as the distinction will alter behavior. The fixup happens in the printer when
 * printing this node.
 */
export const enum CommonJSExportIdentifierBase {
  Exports,
  ModuleDotExports,
}

/**
 * This is similar to EIdentifier but it represents class-private fields and
 * methods. It can be used where computed properties can be used, such as
 * EIndex and Property.
 */
export type PrivateIdentifier = u64;

/**
 * In development mode, the new JSX transform has a few special props
 * - `React.jsxDEV(type, arguments, key, isStaticChildren, source, self)`
 * - `arguments`:
 *      `{ ...props, children: children, }`
 * - `source`: https://github.com/babel/babel/blob/ef87648f3f05ccc393f89dea7d4c7c57abf398ce/packages/babel-plugin-transform-react-jsx-source/src/index.js#L24-L48
 *   ```text
 *   {
 *      fileName: string | null,
 *      columnNumber: number | null,
 *      lineNumber: number | null,
 *   }
 *   ```
 * - `children`:
 *     - static the function is React.jsxsDEV, "jsxs" instead of "jsx"
 *     - one child? the function is React.jsxDEV,
 *     - no children? the function is React.jsxDEV and children is an empty array.
 * `isStaticChildren`: https://github.com/facebook/react/blob/4ca62cac45c288878d2532e5056981d177f9fdac/packages/react/src/jsx/ReactJSXElementValidator.js#L369-L384
 *     This flag means children is an array of JSX Elements literals.
 *     The documentation on this is sparse, but it appears that
 *     React just calls Object.freeze on the children array.
 *     Object.freeze, historically, is quite a bit slower[0] than just not doing that.
 *     Given that...I am choosing to always pass "false" to this.
 *     This also skips extra state that we'd need to track.
 *     If React Fast Refresh ends up using this later, then we can revisit this decision.
 *  [0]: https://github.com/automerge/automerge/issues/177
 */
export class JSXElement implements Value {
  constructor(
    /**
     * JSX tag name
     * `<div>` => E.String.init("div")
     * `<MyComponent>` => E.Identifier{.ref = symbolPointingToMyComponent }
     * null represents a fragment
     */
    public tag: Expr | null,
    /** JSX props */
    readonly properties: Inline<Pinned<Vec<Pinned<AstGProperty>>>>,
    /** JSX element children `<div>{this_is_a_child_element}</div>` */
    readonly children: Inline<Pinned<Vec<Expr>>>,
    /** needed to make sure parse and visit happen in the same order */
    readonly keyPropIndex: i32,
    readonly flags: u8,
    readonly closeTagLoc: Loc,
  ) {}

  intoDataStore(this: Pinned<JSXElement>): Data {
    return { kind: DataKind.EJsxElement, value: append<Pinned<JSXElement>>(this) };
  }
}

export function jsxSpecialPropFromBytes(s: Bytes): JSXSpecialProp | null {
  return jsxspecialpropmapGet(s);
}

/**
 * `packed(4)` lowers the alignment to 4 so `expr::Data` (and therefore `Expr`)
 * drop to align 4 and pack into 16 bytes; the `f64` stays a single scalar so
 * `.value()` is one `movsd`/`ldr`. The field is private because comparisons on
 * a packed `f64` field would require `&this.value` (an unaligned reference);
 * callers go through `value()` / `new()` which copy by value.
 */
export type ENumber = number;

export function newNumber(value: number): ENumber {
  return value;
}

/**
 * String concatenation with numbers is required by the TypeScript compiler for
 * "constant expression" handling in enums. We can match the behavior of a JS VM
 * by calling out to the APIs in WebKit which are responsible for this operation.
 *
 * This can return `null` in wasm builds to avoid linking JSC
 */
export function numberToString(self: ENumber): Bytes | null {
  return numberToStringFromF64(self);
}

function numberToStringFromF64(value: number): Bytes | null {
  if (value === Math.trunc(+value) && value < (0x7fffffff as number) && value > (-0x80000000 as number)) {
    const intValue = i64OfFloat(value);
    const abs = unsignedAbsI64(intValue);
    // do not allocate for a small set of constant numbers: -100 through 100
    if (usizeOf(abs) < 101) return intValue < 0n ? NEG_DOUBLE_DIGIT_AT_HAND[usizeOf(abs)] : DOUBLE_DIGIT_AT_HAND[usizeOf(abs)];
    // i32 fits in 11 bytes ("-2147483648"); format on stack then bump-copy.
    const stack = zeros(16);
    const s = bufPrint(stack, `${int(intValue & 0xffffffffn) | 0}`);
    if (s === null) return null;
    return allocSliceCopy2(s);
  }
  if (!rawEquals(value, value)) return letters("NaN");
  if (numberIsInfinite(+value) && numberIsSignNegative(+value)) return letters("-Infinity");
  if (numberIsInfinite(+value)) return letters("Infinity");
  const buf = zeros(124);
  const s = FormatDouble.dtoa(buf, value);
  // do not attempt to implement the spec here, it would be error prone.
  return allocSliceCopy2(s);
}

export function numberToUsize(self: ENumber): usize {
  return numberTo(self);
}

function numberTo(self: ENumber): usize {
  "use inline";
  const clamped = numberMin(+numberMax(+Math.trunc(+self), +0), +usizeMAXASF64());
  return usizeFromF64(clamped);
}

const MAX_AS_F64: number = ((): number => {
  const max = USIZE_MAX;
  if (max > floatOf(0x7fefffffffffffffn)) return floatOf(0x7fefffffffffffffn);
  return max;
})();

export class BigInt implements Value {
  constructor(public value: Bytes) {}

  intoDataStore(this: Pinned<BigInt>): Data {
    return { kind: DataKind.EBigInt, value: append<Pinned<BigInt>>(this) };
  }

  /**
   * `value` may carry a `0x`/`0o`/`0b` prefix. A leading zero is otherwise
   * a syntax error, so any literal that starts with `0` and has more than
   * one character is a radix literal.
   */
  static hasRadix(v: Bytes): boolean {
    "use inline";
    return v.length >= 2 && v[0] === ch("0");
  }

  /**
   * `Some(equal)` when the comparison is decidable from the source text, or
   * `null` when either side has a radix prefix and the values differ.
   */
  static checkEquality(a: Bytes, b: Bytes): boolean | null {
    "use inline";
    if (isSame(a, b)) return true;
    if (!BigInt.hasRadix(a) && !BigInt.hasRadix(b)) return false;
    return null;
  }
}

/**
 * A JSON value inside an `ObjectJSON` / `ArrayJSON`. The layout is read
 * from C++ (`JSONRowsToJS.cpp`).
 */
export const enum JsonValueKind {
  Null,
  Boolean,
  Number,
  String,
  Object,
  Array,
}
export type JsonValue =
  | { readonly kind: JsonValueKind.Null }
  | { readonly kind: JsonValueKind.Boolean; readonly value: boolean }
  | { readonly kind: JsonValueKind.Number; readonly value: ENumber }
  | { readonly kind: JsonValueKind.String; readonly value: Bytes }
  | { readonly kind: JsonValueKind.Object; readonly value: Gc<Ref<ObjectJSON>> }
  | { readonly kind: JsonValueKind.Array; readonly value: Gc<Ref<ArrayJSON>> };

export function jsonValueWriteToHasher(self: JsonValue, hasher: Pinned<Wyhash>): void {
  switch (self.kind) {
    case JsonValueKind.Null:
      update(hasher, INIT_TABLE);
      return;
    case JsonValueKind.Boolean:
      update(hasher, twoBytes(1, bitOf(self.value)));
      return;
    case JsonValueKind.Number: {
      const n = self.value;
      update(hasher, WRITE_TO_HASHER_TABLE);
      update(hasher, bytesOf64(bitsOf(n)));
      return;
    }
    case JsonValueKind.String: {
      const s = self.value;
      update(hasher, WRITE_TO_HASHER_TABLE_2);
      update(hasher, s);
      return;
    }
    case JsonValueKind.Object: {
      const o = storeRefGet2(self.value);
      update(hasher, WRITE_TO_HASHER_TABLE_3);
      update(hasher, bytesOf32(o.properties().length));
      for (const item of o.properties()) {
        update(hasher, item.key);
        jsonValueWriteToHasher(item.value, hasher);
      }
      return;
    }
    case JsonValueKind.Array: {
      const a = storeRefGet2(self.value);
      update(hasher, WRITE_TO_HASHER_TABLE_4);
      update(hasher, bytesOf32(a.items().length));
      for (const item of a.items()) jsonValueWriteToHasher(item, hasher);
      return;
    }
  }
}

export function templateContentsCooked(self: TemplateContents): Pinned<EString> {
  "use inline";
  if (self.kind === TemplateContentsKind.Cooked) return self.value;
  unreachable();
}

function templateContentsCookedMut(self: Ref<TemplateContents>): Pinned<EString> {
  "use inline";
  const x = self.value;
  if (x.kind === TemplateContentsKind.Cooked) return x.value;
  unreachable();
}

export function jsonValueAsStr(self: JsonValue): Bytes | null {
  "use inline";
  if (self.kind === JsonValueKind.String) return self.value;
  return null;
}

export function jsonValueAsObject(self: JsonValue): ObjectJSON | null {
  "use inline";
  if (self.kind === JsonValueKind.Object) return storeRefGet2<ObjectJSON>(self.value);
  return null;
}

export function jsonValueAsArray(self: JsonValue): ArrayJSON | null {
  "use inline";
  if (self.kind === JsonValueKind.Array) return storeRefGet2<ArrayJSON>(self.value);
  return null;
}

/** One `"key": value` row of an `ObjectJSON`. Layout read from C++. */
export class PropertyJSON implements Value {
  constructor(
    public key: Bytes,
    public keyLoc: Loc,
    public value: JsonValue,
  ) {}

  moved(): PropertyJSON {
    return new PropertyJSON(this.key, this.keyLoc, this.value);
  }

  become(this: Pinned<PropertyJSON>, other: PropertyJSON): void {
    this.key = other.key;
    this.keyLoc = other.keyLoc;
    this.value = other.value;
  }

  copy(): PropertyJSON {
    return new PropertyJSON(this.key, this.keyLoc, this.value);
  }
}

/** Where a `JsonTape`'s buffers (and, in arena mode, the tape itself) live. */
export const enum TapeAllocKind {
  Global,
  Arena,
}
export type TapeAlloc = { readonly kind: TapeAllocKind.Global } | { readonly kind: TapeAllocKind.Arena };

/**
 * How the bytes behind every `Str` on one tape are encoded. JSON tapes are
 * UTF-8 (WTF-8 where an escape named a lone surrogate); the XML parser also
 * produces Latin-1 tapes when its input was a Latin-1 string.
 */
export const enum StrEncoding {
  Utf8,
  Latin1,
  Utf16,
}

/** Everything one parsed JSON document allocates that does not borrow the source. */
export class JsonTape implements Value {
  constructor(
    readonly props: Inline<Pinned<Records<PropertyJSON>>>,
    readonly items: Inline<Pinned<Vec<JsonValue>>>,
    readonly propValueLocs: Inline<Pinned<Vec<Loc>>>,
    readonly itemLocs: Inline<Pinned<Vec<Loc>>>,
    readonly strChunks: Inline<Pinned<Vec<Pinned<Buf>>>>,
    public encoding: StrEncoding,
  ) {}

  static empty(): JsonTape {
    return JsonTape.emptyIn({ kind: TapeAllocKind.Global });
  }

  static emptyIn(alloc: TapeAlloc): JsonTape {
    "use inline";
    return new JsonTape(
      /* props */ new Records<PropertyJSON>(),
      /* items */ new Vec<JsonValue>(),
      /* propValueLocs */ new Vec<i32>(),
      /* itemLocs */ new Vec<i32>(),
      /* strChunks */ new Vec<Pinned<Buf>>(),
      StrEncoding.Utf8,
    );
  }

  /** Pre-size the row buffers (a growth step copies the whole tape). */
  reserve(this: Pinned<JsonTape>, props: usize, items: usize): void {
    "use inline";
    this.props.reserve(props);
    this.propValueLocs.reserve(props);
    this.items.reserve(items);
    this.itemLocs.reserve(items);
  }

  /**
   * The tape allocation's own pointer, for `ObjectJSON.new` /
   * `ArrayJSON.new`.
   *
   * Takes `&mut self` so the result can never be a shared reborrow: the
   * parser keeps writing through this pointer for the rest of the parse, and
   * a `&JsonTape`-derived pointer is frozen and has no permission to do that.
   * Build the pointer with this rather than a bare `NonNull.from`, so the
   * borrow it is derived from cannot silently be the wrong one.
   */
  rootPtr(this: Pinned<JsonTape>): Pinned<JsonTape> {
    return this;
  }

  appendProps(this: Pinned<JsonTape>, rows: Lasting<PropertyJSON[]>, valueLocs: Lasting<Loc[]>): [u32, u32] {
    "use inline";
    const first = this.props.length;
    for (const row of rows) this.props.push(row.copy());
    this.propValueLocs.add(valueLocs);
    return [first, rows.length];
  }

  appendItems(this: Pinned<JsonTape>, rows: Lasting<JsonValue[]>, itemLocs: Lasting<Loc[]>): [u32, u32] {
    "use inline";
    const first = this.items.length;
    this.items.add(rows);
    this.itemLocs.add(itemLocs);
    return [first, rows.length];
  }

  /** Copy decoded string bytes into the tape; chunks grow only within capacity and so never move. */
  allocStr(this: Pinned<JsonTape>, bytes: Bytes): Bytes {
    return this.allocStrJoin(bytes, NOTHING);
  }

  /** `allocStr` of the concatenation `a ++ b`. */
  allocStrJoin(this: Pinned<JsonTape>, a: Bytes, b: Bytes): Bytes {
    const len = a.length + b.length;
    const fits =
      this.strChunks.length > 0 && holdsFor(this.strChunks.room[this.strChunks.length - 1], c => c.room.length - c.length >= len);
    if (!fits) {
      const cap = Math.max(len, JSON_TAPE_STR_CHUNK);
      const chunk = pinned(new Buf(cap));
      this.strChunks.push(chunk);
    }
    const last = this.strChunks.length - 1;
    if (this.strChunks.length === 0) unreachable();
    const chunk = this.strChunks.room[last];
    const start = chunk.length;
    if (len <= 32) {
      for (const item of a) chunk.push(item);
      for (const item of b) chunk.push(item);
    } else {
      chunk.add(a);
      chunk.add(b);
    }
    return chunk.room.subarray(start, chunk.length);
  }

  propValueLocsSpan(this: Pinned<JsonTape>, first: u32, count: u32): Lasting<Loc[]> | null {
    "use inline";
    const to = first + count;
    return first <= to && to <= this.propValueLocs.length ? subarray(this.propValueLocs.room, first, to) : null;
  }

  itemLocsSpan(this: Pinned<JsonTape>, first: u32, count: u32): Lasting<Loc[]> | null {
    "use inline";
    const to = first + count;
    return first <= to && to <= this.itemLocs.length ? subarray(this.itemLocs.room, first, to) : null;
  }

  propsSpan(this: Pinned<JsonTape>, first: u32, count: u32): Lasting<PropertyJSON[]> {
    return subarray(this.props.room, first, first + count);
  }

  /** Returns one object's properties, given the row range from its `ObjectJSON.rows`. */
  properties(this: Pinned<JsonTape>, rows: [u32, u32]): Lasting<PropertyJSON[]> {
    return subarray(this.props.room, rows[0], rows[1]);
  }

  itemsSpan(this: Pinned<JsonTape>, first: u32, count: u32): Lasting<JsonValue[]> {
    return subarray(this.items.room, first, first + count);
  }
}

const JSON_TAPE_STR_CHUNK: usize = 0x1000;

/** `Data.EObjectJSON`: a `(first, count)` span of the document's property-row tape. */
export class ObjectJSON implements Value {
  constructor(
    readonly tape: Pinned<JsonTape>,
    readonly first: u32,
    readonly count: u32,
    readonly closeBraceLoc: Loc,
    readonly isSingleLine: boolean,
  ) {}

  intoDataStore(): Data {
    "use inline";
    const box = boxed(this);
    return { kind: DataKind.EObjectJSON, value: box };
  }

  /** `tape` must be the document's `JsonTape`, and must outlive this node. */
  static new(tape: Pinned<JsonTape>, first: u32, count: u32, isSingleLine: boolean, closeBraceLoc: Loc): ObjectJSON {
    return new ObjectJSON(tape, first, count, closeBraceLoc, isSingleLine);
  }

  /** The tape this node's rows live on. */
  getTape(): Pinned<JsonTape> {
    return this.tape;
  }

  properties(): Lasting<PropertyJSON[]> {
    "use inline";
    if (this.count === 0) return [];
    return this.tape.propsSpan(this.first, this.count);
  }

  /**
   * The tape rows that hold `properties`. Code that keeps the tape alive longer than
   * this node can store the range and read it back with `JsonTape.properties`.
   */
  rows(): [u32, u32] {
    return [this.first, (this.first + this.count) >>> 0];
  }

  /** Parallel to `properties`; `null` unless the parse recorded value locations. */
  valueLocs(): Lasting<Loc[]> | null {
    "use inline";
    if (this.count === 0) return [];
    return this.tape.propValueLocsSpan(this.first, this.count);
  }

  get(key: Bytes): JsonValue | null {
    "use inline";
    const result = this.properties().find(item => isSame(item.key, key)) ?? null;
    return result !== null ? result.value : null;
  }
}

/** `Data.EArrayJSON`: a `(first, count)` span of the document's item tape. */
export class ArrayJSON implements Value {
  constructor(
    readonly tape: Pinned<JsonTape>,
    readonly first: u32,
    readonly count: u32,
    readonly closeBracketLoc: Loc,
    readonly isSingleLine: boolean,
  ) {}

  intoDataStore(): Data {
    "use inline";
    const box = boxed(this);
    return { kind: DataKind.EArrayJSON, value: box };
  }

  /** `tape` must be the document's `JsonTape`, and must outlive this node. */
  static new(tape: Pinned<JsonTape>, first: u32, count: u32, isSingleLine: boolean, closeBracketLoc: Loc): ArrayJSON {
    return new ArrayJSON(tape, first, count, closeBracketLoc, isSingleLine);
  }

  /** The tape this node's rows live on. */
  getTape(): Pinned<JsonTape> {
    return this.tape;
  }

  items(): Lasting<JsonValue[]> {
    "use inline";
    if (this.count === 0) return [];
    return this.tape.itemsSpan(this.first, this.count);
  }

  /** Parallel to `items`; `null` unless the parse recorded item locations. */
  itemLocs(): Lasting<Loc[]> | null {
    "use inline";
    if (this.count === 0) return [];
    return this.tape.itemLocsSpan(this.first, this.count);
  }
}

export class EObject {
  readonly serial: Inline<Lasting<usize[]>, 1> = [0];

  constructor(
    readonly properties: Inline<Pinned<Vec<Pinned<AstGProperty>>>>,
    public commaAfterSpread: Loc,
    public isSingleLine: boolean,
    public isParenthesized: boolean,
    public wasOriginallyMacro: boolean,
    public closeBraceLoc: Loc,
  ) {}

  become(other: EObject): void {
    this.properties.become(other.properties);
    this.commaAfterSpread = other.commaAfterSpread;
    this.isSingleLine = other.isSingleLine;
    this.isParenthesized = other.isParenthesized;
    this.wasOriginallyMacro = other.wasOriginallyMacro;
    this.closeBraceLoc = other.closeBraceLoc;
  }

  static default(): EObject {
    return EObject.default2();
  }

  intoDataStore(): Data {
    return { kind: DataKind.EObject, value: append<EObject>(this) };
  }

  intoDataAlloc(): Data {
    "use inline";
    return { kind: DataKind.EObject, value: storeRefFromBump<EObject>(alloc(this)) };
  }

  static default2(): EObject {
    "use inline";
    return new EObject(
      /* properties */ astAllocVec<Pinned<AstGProperty>>(),
      /* commaAfterSpread */ LOC_EMPTY,
      /* isSingleLine */ false,
      /* isParenthesized */ false,
      /* wasOriginallyMacro */ false,
      /* closeBraceLoc */ LOC_EMPTY,
    );
  }

  get(key: Bytes): Expr | null {
    "use inline";
    const property = this.asProperty(key);
    return property !== null ? property.expr : null;
  }

  asProperty(name: Bytes): Query | null {
    const all = vecSlice<Vec<Pinned<AstGProperty>>, Pinned<AstGProperty>>(this.properties);
    for (let i = 0; i < all.length; i++) {
      const prop = all[i];
      const value = prop.value;
      if (value === null) continue;
      const key = prop.key;
      if (key === null) continue;
      const data = key.data;
      if (data.kind !== DataKind.EString) continue;
      const keyStr = data.value;
      if (storeRefAsPtr<Pinned<EString>>(keyStr)!.eqlBytes(name)) return new Query(value, key.loc, i >>> 0);
    }
    return null;
  }

  hasProperty(name: Bytes): boolean {
    for (const prop of vecSlice<Vec<Pinned<AstGProperty>>, Pinned<AstGProperty>>(this.properties)) {
      const key = prop.key;
      if (key === null) continue;
      const data = key.data;
      if (data.kind !== DataKind.EString) continue;
      const keyStr = data.value;
      if (storeRefAsPtr<Pinned<EString>>(keyStr)!.eqlBytes(name)) return true;
    }
    return false;
  }

  put(key: Bytes, expr: Expr): void {
    const q = this.asProperty(key);
    if (q !== null) {
      vecSliceMut(this.properties)[q.i].value = expr;
    } else {
      const key2 = Expr.allocate(pinned(EString.init(key)), expr.loc);
      const flags = ownKeyPropertyFlags(key2);
      vecAppend2(
        this.properties,
        pinned(
          new AstGProperty(
            /* initializer */ null,
            PropertyKind.Normal,
            flags,
            /* classStaticBlock */ null,
            /* tsDecorators */ [],
            key2,
            /* value */ expr,
            { kind: MetadataKind.MNone },
          ),
        ),
      );
    }
  }

  putString(key: Bytes, value: Bytes): void {
    "use inline";
    this.put(key, Expr.allocate(pinned(EString.init(value)), LOC_EMPTY));
  }

  /**
   * Walks `rope` segments, creating nested objects as needed, and returns
   * the leaf `E.Object` expression.
   */
  getOrPutObject(rope: Pinned<Rope>): Expr {
    const s = dataEString(rope.head.data);
    if (s === null) throw new ThrownSetError(SetError.Clobber);
    const headKey = storeRefAsPtr<Pinned<EString>>(s)!.data;
    const existing = this.get(headKey);
    if (existing !== null) {
      const data = existing.data;
      if (data.kind === DataKind.EArray) {
        const array = data.value;
        const next = rope.next;
        if (next === null) throw new ThrownSetError(SetError.Clobber);
        const all = storeRefAsPtr<EArray>(array)!.items;
        if (all.length > 0) {
          const last = all.room[all.length - 1];
          const data = last.data;
          if (data.kind === DataKind.EObject) {
            const obj = data.value;
            return storeRefAsPtr<EObject>(obj)!.getOrPutObject(next);
          }
          throw new ThrownSetError(SetError.Clobber);
        }
        throw new ThrownSetError(SetError.Clobber);
      }
      if (data.kind === DataKind.EObject) {
        const object = data.value;
        const next = rope.next;
        if (next !== null) return storeRefAsPtr<EObject>(object)!.getOrPutObject(next);
        return existing;
      }
      throw new ThrownSetError(SetError.Clobber);
    }
    const next = rope.next;
    if (next !== null) {
      const obj = Expr.init(EObject.default2(), rope.head.loc, ownIntoDataStore);
      const data = obj.data;
      if (data.kind !== DataKind.EObject) unreachable();
      const o = data.value;
      const out = storeRefAsPtr<EObject>(o)!.getOrPutObject(next);
      const key = rope.head;
      const flags = ownKeyPropertyFlags(rope.head);
      vecAppend2(
        this.properties,
        pinned(
          new AstGProperty(
            /* initializer */ null,
            PropertyKind.Normal,
            flags,
            /* classStaticBlock */ null,
            /* tsDecorators */ [],
            key,
            /* value */ obj,
            { kind: MetadataKind.MNone },
          ),
        ),
      );
      return out;
    }
    const out = Expr.init(EObject.default2(), rope.head.loc, ownIntoDataStore);
    const key = rope.head;
    const flags = ownKeyPropertyFlags(rope.head);
    vecAppend2(
      this.properties,
      pinned(
        new AstGProperty(
          /* initializer */ null,
          PropertyKind.Normal,
          flags,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          key,
          /* value */ out,
          { kind: MetadataKind.MNone },
        ),
      ),
    );
    return out;
  }

  /**
   * Appends a property without checking for an existing key. Callers that
   * need duplicate detection must check `asProperty` with UTF-8 bytes
   * first — a UTF-16 EString key's raw `data` view is not byte-comparable.
   */
  appendProperty(key: Expr, value: Expr): void {
    const flags = ownKeyPropertyFlags(key);
    vecAppend2(
      this.properties,
      pinned(
        new AstGProperty(
          /* initializer */ null,
          PropertyKind.Normal,
          flags,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          key,
          value,
          { kind: MetadataKind.MNone },
        ),
      ),
    );
  }

  /** Assumes each key in the property is a string */
  alphabetizeProperties(): void {
    sortSliceBy(vecSliceMut(this.properties), objectSorterIsLessThan);
  }
}

/**
 * Dotted-key path used by the INI parser (`getOrPutObject`).
 *
 * Segments live in the bump arena and are bulk-freed at arena reset.
 */
export class Rope implements Value {
  constructor(
    readonly head: Expr,
    public next: Pinned<Rope> | null,
  ) {}

  append(this: Pinned<Rope>, expr: Expr): void {
    // Walk to the tail iteratively: recursing once per node overflows the
    // native stack on adversarially deep ropes (e.g. an `.npmrc` section
    // header with thousands of dot-separated segments).
    let tail: Aim<Pinned<Rope> | null> = new ToNextOfRope(this);
    for (;;) {
      const next = aimed<Pinned<Rope> | null>(tail);
      if (next === null) break;
      tail = new ToNextOfRope(next);
    }
    const next = alloc<Pinned<Rope>>(new Rope(expr, null));
    aim<Pinned<Rope> | null>(tail, next);
  }
}

export const enum SetError {
  OutOfMemory,
  Clobber,
}

/**
 * Data-file parsers (JSON/JSON5/TOML/YAML) define every key as an own
 * property, so an own `"__proto__"` string key must be marked computed:
 * a plain `"__proto__":` key in a printed object literal sets the prototype.
 */
export function ownKeyPropertyFlags(key: Expr): u8 {
  "use inline";
  const data = key.data;
  if (data.kind === DataKind.EString) {
    const keyStr = data.value;
    if (storeRefAsPtr<Pinned<EString>>(keyStr)!.eqlComptime(letters("__proto__"))) return (1 << AstProperty.IsComputed) & 255;
  }
  return PROPERTY_NONE;
}

function objectSorterIsLessThan(lhs: Pinned<AstGProperty>, rhs: Pinned<AstGProperty>): int {
  const a = storeRefAsPtr<Pinned<EString>>(dataEString(lhs.key!.data)!)!.data;
  const b = storeRefAsPtr<Pinned<EString>>(dataEString(rhs.key!.data)!)!.data;
  return orderOfBytes(a, b);
}

export class Spread implements Value {
  constructor(public value: Expr) {}

  intoDataStore(this: Pinned<Spread>): Data {
    return { kind: DataKind.ESpread, value: append<Pinned<Spread>>(this) };
  }
}

/**
 * Discriminants are shared with the C++ switch in
 * `Bun__Temporal__fromDateTimeLiteral`.
 */
export const enum TomlDateTimeKind {
  /** `1979-05-27T00:32:00-07:00` → `Temporal.Instant` */
  OffsetDateTime = 1,
  /** `1979-05-27T07:32:00` → `Temporal.PlainDateTime` */
  LocalDateTime,
  /** `1979-05-27` → `Temporal.PlainDate` */
  LocalDate,
  /** `07:32:00` → `Temporal.PlainTime` */
  LocalTime,
}

/** Unqualified Temporal class name (`Instant`, `PlainDateTime`, …). */
export function tomlDateTimeKindTemporalClass(self: TomlDateTimeKind): Bytes {
  "use inline";
  switch (self) {
    case TomlDateTimeKind.OffsetDateTime:
      return letters("Instant");
    case TomlDateTimeKind.LocalDateTime:
      return letters("PlainDateTime");
    case TomlDateTimeKind.LocalDate:
      return letters("PlainDate");
    default:
      return letters("PlainTime");
  }
}

/** JavaScript string literal type */
export class EString implements Value {
  constructor(
    public data: Bytes,
    public next: Pinned<EString> | null,
    public end: Pinned<EString> | null,
    public ropeLen: u32,
    public preferTemplate: boolean,
    public isUtf16: boolean,
    /**
     * Set only by the TOML parser on a date/time literal (`data` is its
     * ASCII source text). The TOML AST never enters the JS visit passes;
     * the sinks that materialize or print it check this tag and produce a
     * Temporal value instead of a string.
     */
    public tomlDatetime: TomlDateTimeKind | null,
  ) {}

  moved(): EString {
    return new EString(this.data, this.next, this.end, this.ropeLen, this.preferTemplate, this.isUtf16, this.tomlDatetime);
  }

  become(this: Pinned<EString>, other: EString): void {
    this.data = other.data;
    this.next = other.next;
    this.end = other.end;
    this.ropeLen = other.ropeLen;
    this.preferTemplate = other.preferTemplate;
    this.isUtf16 = other.isUtf16;
    this.tomlDatetime = other.tomlDatetime;
  }

  static default(): Pinned<EString> {
    return EString.default2();
  }

  intoDataStore(this: Pinned<EString>): Data {
    "use inline";
    // Sanity check: assert string is not a null ptr
    return { kind: DataKind.EString, value: append<Pinned<EString>>(this) };
  }

  intoDataAlloc(this: Pinned<EString>): Data {
    "use inline";
    return { kind: DataKind.EString, value: storeRefFromBump<Pinned<EString>>(alloc(this)) };
  }

  static default2(): EString {
    "use inline";
    return new EString(
      /* data */ NOTHING,
      /* next */ null,
      /* end */ null,
      /* ropeLen */ 0,
      /* preferTemplate */ false,
      /* isUtf16 */ false,
      /* tomlDatetime */ null,
    );
  }

  isUtf8(this: Pinned<EString>): boolean {
    return !this.isUtf16;
  }

  slice8(this: Pinned<EString>): Bytes {
    return this.data;
  }

  /** Const constructor for `'static` literals (Prefill globals). */
  static fromStatic(data: Bytes): EString {
    "use inline";
    return new EString(
      data,
      /* next */ null,
      /* end */ null,
      /* ropeLen */ 0,
      /* preferTemplate */ false,
      /* isUtf16 */ false,
      /* tomlDatetime */ null,
    );
  }

  /**
   * `data` is arena-owned (source text or `Expr.Data.Store` / bump arena)
   * and bulk-freed; `StoreStr` records it under the `StoreRef` contract.
   */
  static init(data: Bytes): EString {
    "use inline";
    return new EString(
      data,
      /* next */ null,
      /* end */ null,
      /* ropeLen */ 0,
      /* preferTemplate */ false,
      /* isUtf16 */ false,
      /* tomlDatetime */ null,
    );
  }

  /**
   * A TOML date/time literal; `data` must be ASCII text `Temporal.*.from`
   * accepts verbatim.
   */
  static initTomlDatetime(data: Bytes, kind: TomlDateTimeKind): EString {
    "use inline";
    return new EString(
      data,
      /* next */ null,
      /* end */ null,
      /* ropeLen */ 0,
      /* preferTemplate */ false,
      /* isUtf16 */ false,
      /* tomlDatetime */ kind,
    );
  }

  /**
   * E.String containing non-ascii characters may not fully work.
   * https://github.com/oven-sh/bun/issues/11963
   * More investigation is needed.
   */
  static initReEncodeUtf8(utf82: Bytes): EString {
    if (firstNonAscii(utf82) === null) return EString.init(utf82);
    // PERF: transcodes to a heap Vec then copies into the bump
    // arena — profile.
    // `fail_if_invalid = false` means the only possible error is `OutOfMemory`.
    const utf16 = pinned(
      handleOom_VecU16ToUTF16Error(caught((): Pinned<Vec<u16>> => toUtf16AllocForReal(utf82, false, false), ThrownToUTF16Error)),
    );
    const arenaSlice = allocSliceCopy(utf16.all());
    return initUtf16(arenaSlice);
  }

  /**
   * Ensure `data` is UTF-8 (transcode from UTF-16 rope if needed).
   * `lexer.rs::to_utf8_e_string` only ever calls this on a freshly-decoded
   * non-rope string; the heavy rope-walk path is in the gated impl below.
   */
  toUtf8(this: Pinned<EString>): void {
    if (!this.isUtf16) return;
    const v = pinned(toUtf8Alloc(slice16(this)));
    this.data = allocSliceCopy2(v.bytes());
    this.isUtf16 = false;
  }

  isBlank(this: Pinned<EString>): boolean {
    return len(this) === 0;
  }

  isPresent(this: Pinned<EString>): boolean {
    return len(this) > 0;
  }

  /**
   * Flatten any rope and return UTF-8 bytes.
   * Resolves the rope into the bump arena, then transcodes if UTF-16.
   */
  slice(this: Pinned<EString>): Bytes {
    this.resolveRopeIfNeeded();
    return this.string();
  }

  eqlBytes(this: Pinned<EString>, other: Bytes): boolean {
    "use inline";
    if (this.isUtf8()) return isSame(this.data, other);
    return utf16EqlString(slice16(this), other);
  }

  eqlComptime(this: Pinned<EString>, value: Bytes): boolean {
    if (!this.isUtf8()) return eqlComptimeUtf16(slice16(this), value);
    if (this.next === null) return storeStrEq_267(this.data, value);
    return this.eql8Rope(value);
  }

  eql8Rope(this: Pinned<EString>, value: Bytes): boolean {
    if (this.ropeLen !== value.length) return false;
    let i: usize = 0;
    let next: Pinned<EString> | null = this;
    for (;;) {
      if (next === null) break;
      if (!isSame(next.data, value.subarray(i, i + next.data.length))) return false;
      i += next.data.length;
      const x: Pinned<EString> | null = next.next;
      next = x !== null ? storeRefGet<Pinned<EString>>(x) : null;
    }
    return true;
  }

  /** Flatten in place. Parser only; shared-AST readers use `flattened`. */
  resolveRopeIfNeeded(this: Pinned<EString>): void {
    "use inline";
    if (this.next === null || !this.isUtf8()) return;
    this.data = this.flattenRope();
    this.next = null;
  }

  /** `self` if not a rope, else a copy flattened into `bump`. Never writes to `self`. */
  flattened(this: Pinned<EString>): Flattened {
    if (this.next === null || !this.isUtf8()) return { kind: FlattenedKind.Borrowed, value: this };
    const copy_ = pinned(this.shallowClone());
    copy_.data = this.flattenRope();
    copy_.next = null;
    return { kind: FlattenedKind.Owned, value: copy_ };
  }

  /** The rope's bytes, concatenated into a fresh `bump` slice. */
  flattenRope(this: Pinned<EString>): Bytes {
    const bytes = pinned(new Buf(this.ropeLen));
    bytes.add(this.data);
    let str_ = this.next;
    for (;;) {
      if (str_ === null) break;
      bytes.add(storeRefGet(str_).data);
      str_ = storeRefGet(str_).next;
    }
    return babyVecIntoBumpSlice_U8(bytes);
  }

  /**
   * Return UTF-8 bytes, transcoding if UTF-16.
   * The transcode allocates via the global arena then copies into `bump`.
   */
  string(this: Pinned<EString>): Bytes {
    "use inline";
    // `this.data` is arena-owned with the same lifetime as `bump`;
    // StoreStr re-borrows under that contract.
    if (this.isUtf8()) return this.data;
    const v = pinned(toUtf8Alloc(slice16(this)));
    return allocSliceCopy2(v.bytes());
  }

  stringCloned(this: Pinned<EString>): Bytes {
    if (this.isUtf8()) return allocSliceCopy2(this.data);
    const v = pinned(toUtf8Alloc(slice16(this)));
    return allocSliceCopy2(v.bytes());
  }

  hash(this: Pinned<EString>): u64 {
    if (this.isBlank()) return 0n;
    if (this.isUtf8()) return hash(this.data);
    return hash(
      storedAll(slice16(this), 2, (bytes, to, at) => {
        store16(to, at, load16(to, at) | bytes);
      }),
    );
  }

  isIdentifier(this: Pinned<EString>): boolean {
    "use inline";
    if (!this.isUtf8()) return isIdentifierUtf16(slice16(this));
    return isIdentifier(this.slice());
  }

  /**
   * Compares two strings lexicographically for JavaScript semantics.
   * Both strings must share the same encoding (UTF-8 vs UTF-16).
   */
  order(this: Pinned<EString>, other: Pinned<EString>): int {
    "use inline";
    if (this.isUtf8()) return order(this.data, other.data);
    return orderT(slice16(this), slice16(other));
  }

  javascriptLength(this: Pinned<EString>): u32 | null {
    // We only support ascii ropes for now
    if (this.ropeLen > 0) return this.ropeLen;
    if (this.isUtf8()) {
      if (!isAllAscii(this.data)) return null;
      return this.data.length >>> 0;
    }
    return slice16(this).length;
  }

  eqlString(this: Pinned<EString>, other: Pinned<EString>): boolean {
    if (this.isUtf8()) {
      if (other.isUtf8()) return isSame(this.data, other.data);
      return utf16EqlString(slice16(other), this.data);
    }
    if (other.isUtf8()) return utf16EqlString(slice16(this), other.data);
    return isSameList<u16>(slice16(this), slice16(other), (x, y) => x === y);
  }

  /**
   * Shallow field-wise copy. `EString` is structurally `Copy` (slice ref +
   * `Option<NonNull>` rope links + scalars) but does not derive it to keep
   * rope-ownership intent explicit; use this for field-wise copies.
   */
  shallowClone(this: Pinned<EString>): EString {
    "use inline";
    return new EString(this.data, this.next, this.end, this.ropeLen, this.preferTemplate, this.isUtf16, this.tomlDatetime);
  }

  /**
   * Link `other` onto this string's rope tail. Mutates both ropes: neither may have another owner.
   *
   * `other` MUST be Store/arena-allocated (callers pass
   * `Expr.init(EString, ...).data.e_string_mut()` or a freshly
   * `Store.append`ed node); its address is captured as a `StoreRef`.
   */
  push(this: Pinned<EString>, other: Pinned<EString>): void {
    if (other.ropeLen === 0) other.ropeLen = other.data.length >>> 0;
    if (this.ropeLen === 0) this.ropeLen = this.data.length >>> 0;
    this.ropeLen = (this.ropeLen + other.ropeLen) >>> 0;
    // Caller contract — `other` lives in the AST Store/arena and outlives
    // the next reset, so capturing its address as a `StoreRef` is sound.
    const otherRef = storeRefFromBump(other);
    if (this.next === null) {
      this.next = otherRef;
      this.end = otherRef;
      return;
    }
    let end = this.end!;
    while (storeRefGet(end).next !== null) end = storeRefGet(end).end!;
    // `end` points into the live Store; rope nodes are mutated in
    // place via `StoreRef::DerefMut` (single-threaded visitor).
    storeRefAsPtr<Pinned<EString>>(end)!.next = otherRef;
    this.end = otherRef;
  }
}

/** `EString.flattened` result: the node itself, or an owned copy when a rope was flattened. */
export const enum FlattenedKind {
  Borrowed,
  Owned,
}
export type Flattened =
  | { readonly kind: FlattenedKind.Borrowed; readonly value: Pinned<EString> }
  | { readonly kind: FlattenedKind.Owned; readonly value: Pinned<EString> };

function arraySorterIsLessThan(lhs: Expr, rhs: Expr): int {
  return storeRefAsPtr<Pinned<EString>>(dataEString(lhs.data)!)!.order(storeRefGet(dataEString(rhs.data)!));
}

export class TemplatePart implements Value {
  constructor(
    public value: Expr,
    public tailLoc: Loc,
    public tail: TemplateContents,
  ) {}
}

export class TemplateTag implements Value {
  constructor(
    public expr: Expr,
    readonly kind: CallKind,
  ) {}

  copy(): TemplateTag {
    return new TemplateTag(this.expr, this.kind);
  }

  static new(expr: Expr): TemplateTag {
    "use inline";
    return new TemplateTag(expr, callKindOf(expr));
  }
}

export class Template implements Value {
  constructor(
    public tag: Pinned<TemplateTag> | null,
    /**
     * Arena-owned mutable slice. Stored as a
     * `StoreSlice` so writers (`substituteSingleUseSymbolInExpr`, the
     * visit pass, `foldStringAddition`) retain mutable provenance. Use
     * `parts()` / `partsMut()` for ergonomic access; never null.
     */
    public parts: Lasting<Pinned<TemplatePart>[]>,
    public head: TemplateContents,
  ) {}

  intoDataStore(this: Pinned<Template>): Data {
    return { kind: DataKind.ETemplate, value: append<Pinned<Template>>(this) };
  }

  /**
   * Empty `StoreSlice<TemplatePart>` for parts-less templates (e.g. tagged
   * no-substitution literals).
   */
  static emptyParts(): Lasting<Pinned<TemplatePart>[]> {
    return [];
  }

  getParts(this: Pinned<Template>): Lasting<Pinned<TemplatePart>[]> {
    return this.parts;
  }

  partsMut(this: Pinned<Template>): Lasting<Pinned<TemplatePart>[]> {
    return this.parts;
  }

  /** "`a${'b'}c`" => "`abc`" */
  fold(this: Pinned<Template>, loc: Loc): Expr {
    if (this.tag !== null || (this.head.kind === TemplateContentsKind.Cooked && !templateContentsCooked(this.head).isUtf8())) {
      // we only fold utf-8/ascii for now
      // `self` is Store/arena-allocated, so capturing its address as a
      // `StoreRef` is sound.
      const data: Data = { kind: DataKind.ETemplate, value: storeRefFromBump<Pinned<Template>>(this) };
      return new Expr(loc, data);
    }
    if (this.getParts().length === 0) {
      const ref = new Ref<TemplateContents>(this.head);
      const result = templateContentsCookedMut(ref);
      this.head = ref.value;
      const old = pinned(result.moved());
      result.become(EString.default2());
      return Expr.init(old, loc, ownIntoDataStore);
    }
    const parts = pinned(roomy<Pinned<TemplatePart>>(this.getParts().length));
    const ref = new Ref<TemplateContents>(this.head);
    const result = templateContentsCookedMut(ref);
    this.head = ref.value;
    const old = pinned(result.moved());
    result.become(EString.default2());
    let head = Expr.init(old, loc, ownIntoDataStore);
    for (const partSrc of this.getParts()) {
      // Field-wise copy (TemplatePart is not `Copy` only
      // because `EString` does not derive it; all fields are structurally `Copy`).
      const part = pinned(new TemplatePart(partSrc.value, partSrc.tailLoc, templateContentsShallowClone(partSrc.tail)));
      part.value = part.value.unwrapInlined();
      const data = part.value.data;
      switch (data.kind) {
        case DataKind.ENumber: {
          const s = numberToString(data.value);
          if (s !== null) part.value = Expr.init(pinned(EString.init(s)), part.value.loc, ownIntoDataStore);
          break;
        }
        case DataKind.ENull:
          part.value = Expr.init(pinned(EString.init(letters("null"))), part.value.loc, ownIntoDataStore);
          break;
        case DataKind.EBoolean:
          part.value = Expr.init(pinned(EString.init(data.value ? letters("true") : letters("false"))), part.value.loc, ownIntoDataStore);
          break;
        case DataKind.EUndefined:
          part.value = Expr.init(pinned(EString.init(letters("undefined"))), part.value.loc, ownIntoDataStore);
          break;
        case DataKind.EBigInt: {
          const value = data.value;
          if (!BigInt.hasRadix(storeRefAsPtr<Pinned<BigInt>>(value)!.value))
            part.value = Expr.init(pinned(EString.init(storeRefAsPtr<Pinned<BigInt>>(value)!.value)), part.value.loc, ownIntoDataStore);
          break;
        }
      }
      const partData = part.value.data;
      if (
        partData.kind === DataKind.EString &&
        templateContentsCooked(part.tail).isUtf8() &&
        storeRefAsPtr<Pinned<EString>>(dataEString(part.value.data)!)!.isUtf8()
      ) {
        if (parts.length === 0) {
          if (len(storeRefAsPtr<Pinned<EString>>(dataEString(part.value.data)!)!) > 0) {
            const ref = new Ref<Data>(head.data);
            const stringMut = dataEStringMut(ref);
            head = head.withData(ref.value);
            const expr = Expr.init(
              pinned(storeRefAsPtr<Pinned<EString>>(dataEString(part.value.data)!)!.shallowClone()),
              LOC_EMPTY,
              ownIntoDataStore,
            );
            stringMut!.push(dataEStringMut(new Ref<Data>(expr.data))!);
          }
          if (len(templateContentsCooked(part.tail)) > 0) {
            const ref = new Ref<Data>(head.data);
            const stringMut = dataEStringMut(ref);
            head = head.withData(ref.value);
            const ref2 = new Ref<TemplateContents>(part.tail);
            const mut = templateContentsCookedMut(ref2);
            part.tail = ref2.value;
            const old = pinned(mut.moved());
            mut.become(EString.default2());
            const expr = Expr.init(old, part.tailLoc, ownIntoDataStore);
            stringMut!.push(dataEStringMut(new Ref<Data>(expr.data))!);
          }
          continue;
        }
        const last = parts.length - 1;
        if (parts.length === 0) unreachable();
        const prevPart = parts.room[last];
        if (templateContentsCooked(prevPart.tail).isUtf8()) {
          if (len(storeRefAsPtr<Pinned<EString>>(dataEString(part.value.data)!)!) > 0) {
            const ref = new Ref<TemplateContents>(prevPart.tail);
            const mut = templateContentsCookedMut(ref);
            prevPart.tail = ref.value;
            const expr = Expr.init(
              pinned(storeRefAsPtr<Pinned<EString>>(dataEString(part.value.data)!)!.shallowClone()),
              LOC_EMPTY,
              ownIntoDataStore,
            );
            mut.push(dataEStringMut(new Ref<Data>(expr.data))!);
          }
          if (len(templateContentsCooked(part.tail)) > 0) {
            const ref = new Ref<TemplateContents>(prevPart.tail);
            const mut = templateContentsCookedMut(ref);
            prevPart.tail = ref.value;
            const ref2 = new Ref<TemplateContents>(part.tail);
            const cookedMut2 = templateContentsCookedMut(ref2);
            part.tail = ref2.value;
            const old = pinned(cookedMut2.moved());
            cookedMut2.become(EString.default2());
            const expr = Expr.init(old, part.tailLoc, ownIntoDataStore);
            mut.push(dataEStringMut(new Ref<Data>(expr.data))!);
          }
        } else {
          parts.push(part);
        }
      } else {
        parts.push(part);
      }
    }
    if (parts.length === 0) {
      // parts.deinit() — drop is implicit
      const ref = new Ref<Data>(head.data);
      const stringMut = dataEStringMut(ref);
      head = head.withData(ref.value);
      stringMut!.resolveRopeIfNeeded();
      return head;
    }
    // Arena-owned mutable slice; `into_bump_slice_mut()` preserves write
    // provenance for downstream mutators.
    return Expr.init(
      pinned(
        new Template(null, parts.all(), {
          kind: TemplateContentsKind.Cooked,
          value: storeRefAsPtr<Pinned<EString>>(dataEString(head.data)!)!.shallowClone(),
        }),
      ),
      loc,
      ownIntoDataStore,
    );
  }
}

export const enum TemplateContentsKind {
  Cooked,
  Raw,
}
export type TemplateContents =
  | { readonly kind: TemplateContentsKind.Cooked; readonly value: Pinned<EString> }
  | { readonly kind: TemplateContentsKind.Raw; readonly value: Bytes };

export function templateContentsIsUtf8(self: TemplateContents): boolean {
  "use inline";
  if (self.kind === TemplateContentsKind.Cooked) {
    if (self.value.isUtf8()) return true;
  }
  return false;
}

/**
 * Field-wise copy. `EString` is structurally
 * `Copy` but does not derive it; use `shallowClone` for the cooked arm.
 */
export function templateContentsShallowClone(self: TemplateContents): TemplateContents {
  "use inline";
  if (self.kind === TemplateContentsKind.Cooked) return { kind: TemplateContentsKind.Cooked, value: self.value.shallowClone() };
  return { kind: TemplateContentsKind.Raw, value: self.value };
}

export class ERegExp implements Value {
  constructor(
    public value: Bytes,
    /**
     * This exists for JavaScript bindings
     * The RegExp constructor expects flags as a second argument.
     * We want to avoid re-lexing the flags, so we store them here.
     * This is the index of the first character in a flag, not the "/"
     * /foo/gim
     *      ^
     */
    readonly flagsOffset: u16 | null,
  ) {}

  intoDataStore(this: Pinned<ERegExp>): Data {
    return { kind: DataKind.ERegExp, value: append<Pinned<ERegExp>>(this) };
  }

  pattern(this: Pinned<ERegExp>): Bytes {
    "use inline";
    // Between the first slash and the last: flags have none. Not `trim`: a pattern can end in `\/`.
    const end = immutableLastIndexOfChar(this.value, ch("/")) ?? 0;
    return 1 <= end && end <= this.value.length ? this.value.subarray(1, end) : NOTHING;
  }

  flags(this: Pinned<ERegExp>): Bytes {
    // Behind the last slash. Not by `flagsOffset`, which wraps at 65,536.
    const slash = immutableLastIndexOfChar(this.value, ch("/"));
    let bytes: Bytes | null;
    if (slash !== null) {
      const from = slash + 1;
      bytes = from <= this.value.length ? this.value.subarray(from) : null;
    } else {
      bytes = null;
    }
    return bytes ?? NOTHING;
  }
}

export class Await implements Value {
  constructor(public value: Expr) {}

  intoDataStore(this: Pinned<Await>): Data {
    return { kind: DataKind.EAwait, value: append<Pinned<Await>>(this) };
  }
}

export class Yield implements Value {
  constructor(
    public value: Expr | null,
    public isStar: boolean,
  ) {}

  intoDataStore(this: Pinned<Yield>): Data {
    return { kind: DataKind.EYield, value: append<Pinned<Yield>>(this) };
  }
}

export class If implements Value {
  constructor(
    public test: Expr,
    public yes: Expr,
    public no: Expr,
  ) {}

  intoDataStore(this: Pinned<If>): Data {
    return { kind: DataKind.EIf, value: append<Pinned<If>>(this) };
  }
}

export class RequireString implements Value {
  constructor(
    readonly importRecordIndex: u32,
    /** Set when `unwrapCommonjsToEsm` turned this `require()` into an import. */
    readonly unwrappedId: u32,
  ) {}

  intoDataStore(): Data {
    return { kind: DataKind.ERequireString, value: this };
  }
}

export type RequireResolveString = u32;

export class InlinedEnum implements Value {
  constructor(
    readonly value: Expr,
    public comment: Bytes,
  ) {}

  intoDataStore(this: Pinned<InlinedEnum>): Data {
    return { kind: DataKind.EInlinedEnum, value: append<Pinned<InlinedEnum>>(this) };
  }
}

export class Import implements Value {
  constructor(
    public expr: Expr,
    public options: Expr,
    public importRecordIndex: u32,
    /**
     * When bundling a string-literal `import("...")`, this is the synthetic
     * namespace symbol minted by `transposeImport`. Property accesses /
     * destructuring of the awaited result are recorded under this ref so the
     * linker can tree-shake unused exports of the importee. `Ref.NONE` when
     * not bundling or the specifier is non-constant.
     */
    readonly namespaceRef: AstRef,
  ) {}

  intoDataStore(this: Pinned<Import>): Data {
    return { kind: DataKind.EImport, value: append<Pinned<Import>>(this) };
  }

  isImportRecordNull(this: Pinned<Import>): boolean {
    return this.importRecordIndex === 0xffffffff;
  }

  importRecordLoader(this: Pinned<Import>): Loader | null {
    const data = this.options.data;
    if (data.kind !== DataKind.EObject) return null;
    const obj = data.value;
    const with_ = storeRefAsPtr<EObject>(obj)!.get(letters("with")) ?? storeRefAsPtr<EObject>(obj)!.get(letters("assert"));
    if (with_ === null) return null;
    const data2 = with_.data;
    if (data2.kind !== DataKind.EObject) return null;
    const withObj = data2.value;
    const letters2 = storeRefAsPtr<EObject>(withObj)!.get(letters("type"));
    if (letters2 === null) return null;
    const str_ = dataAsEString(letters2.data);
    if (str_ === null) return null;
    if (!storeRefAsPtr<Pinned<EString>>(str_)!.isUtf16) {
      const loader = loaderFromString(storeRefAsPtr<Pinned<EString>>(str_)!.data);
      if (loader !== null) {
        if (loader === Loader.Sqlite) {
          const embed = storeRefAsPtr<EObject>(withObj)!.get(letters("embed"));
          if (embed === null) return loader;
          const embedStr = dataAsEString(embed.data);
          if (embedStr === null) return loader;
          if (storeRefAsPtr<Pinned<EString>>(embedStr)!.eqlComptime(letters("true"))) return Loader.SqliteEmbedded;
        }
        return loader;
      }
    }
    return null;
  }
}

export class ThrownSetError {
  constructor(readonly error: SetError) {}
}

export class OfEString {
  static default2(): Pinned<EString> {
    "use inline";
    return EString.default();
  }
}
