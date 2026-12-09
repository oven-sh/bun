"use on demand";
"use among threads";
import { Buf, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiAlphanumeric, isAsciiDigit, isText } from "../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { toDigit } from "../../../rust/integers.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { pinned, searchBy } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, ch, letters, u64 } from "dough";
import { indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { jsWhitespaceLen } from "../../bun-core/string/immutable/whitespace.ts";
import { arrayBitSetHas, arrayBitSetOf, arrayBitSetWithRange } from "../../collections/bit-set.ts";
import { u32Hash } from "../../common/answers.ts";
import { INIT_TABLE } from "../../common/tables.ts";
import { Expr, phaseAt } from "./expr.ts";
import { flowTokenSpanAt } from "./flow.ts";
import {
  type Iter,
  List,
  endOfTokenBefore,
  hasSyntheticNodes,
  ident,
  identIfSome,
  intern,
  isInJsdoc,
  name as astName,
  nameIfSome,
  privateName,
  slice,
  sourceFlags,
} from "./index.ts";
import type { Ident, Name } from "./name.ts";
import { Packed, Tag, nodeAsStmt, nodeParent, nodeParentOfOtherNode, nodeSpan } from "./node.ts";
import { Pat } from "./pat.ts";
import { isImportAttribute, isNestedNamespace } from "./reach.ts";
import { Stmt } from "./stmt.ts";
import { EntityName, type ImportAttributes, TypeNode } from "./ty.ts";
import { type Node, NodeKind } from "./walk.ts";
import { type Steps, stepsOf } from "../code-path/analyzer.ts";
import { isEndReachable } from "../code-path/reach.ts";
import { nodeTagsFromHirExprTag, nodeTagsFrom_1293 } from "../rule.ts";
import type { File } from "../runner.ts";
import { Scope, SemanticSymbol, scopeTree } from "../semantic/index.ts";
import { NONE } from "../semantic/scopes.ts";
import { Span as LintSpanSpan } from "../span.ts";
import { nextToken, skipTrivia, tokenLen } from "../tokens/index.ts";
import { fileOf, locationLocate, rowForType } from "../types/locate.ts";
import type { TsNode } from "../types/node.ts";
import type { Signature } from "../types/signature.ts";
import type { Type } from "../types/ty.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { atomIsNone } from "../../sema/atom.ts";
import {
  ClassOwnerKind,
  DeclKind,
  FnOwnerKind,
  MemberOwnerKind,
  UNREACHABLE,
  getValueOfClassOwner,
  scopeIdIsSome,
} from "../../sema/bind/index.ts";
import { Location, type Row, RowKind } from "../../sema/check/services/vocabulary.ts";
import {
  type Alias as SemaHirAlias,
  type AliasId,
  type Class as SemaHirClass,
  type ClassId,
  EMPTY_ID_LIST,
  EMPTY_SPAN,
  type Enum as SemaHirEnum,
  type EnumId,
  type EnumMember as HirEnumMember,
  type EnumMemberId,
  type Export as SemaHirExport,
  type ExportId,
  type ExportSpec as HirExportSpec,
  type ExportSpecId,
  type ExprTag,
  FLAGS_ASYNC,
  FLAGS_COMPUTED_NAME,
  FLAGS_GENERATOR,
  FLAGS_LITERAL_NAME,
  FLAGS_OPTIONAL,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_REPARSED,
  FLAGS_REST,
  FLAGS_STATIC,
  FLAGS_STRING_NAME,
  type Flags,
  FnBodyKind as SemaHirFnBodyKind,
  type FnId,
  FnKind,
  type Func as HirFunc,
  type Import as SemaHirImport,
  type ImportEquals as HirImportEquals,
  type ImportEqualsId,
  ImportEqualsTargetKind as HirImportEqualsTargetKind,
  type ImportId,
  type ImportSpec as HirImportSpec,
  type ImportSpecId,
  type Interface as HirInterface,
  type InterfaceId,
  type Member as SemaHirMember,
  type MemberId,
  MemberKind,
  type Modifier as SemaHirModifier,
  type ModifierId,
  ModifierKindTag,
  type Module as SemaHirModule,
  type ModuleId,
  ModuleNameKind as HirModuleNameKind,
  NameKind,
  type Param as SemaHirParam,
  type ParamId,
  type Prop as SemaHirProp,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  STMT_ID_NONE,
  type StmtId,
  type TypeNodeId,
  type TypeParam as HirTypeParam,
  type TypeParamId,
  exprIdIsSome,
  fnIdIsSome,
  modifierKindFlag,
  modifierText,
} from "../../sema/hir.ts";

export function getValueOfFnBody(fnBody: FnBody): Expr {
  switch (fnBody.kind) {
    case FnBodyKind.Expr:
      return fnBody.value;
    default:
      unreachable();
  }
}

export function getValueOfKeyKind(keyKind: KeyKind): Name {
  switch (keyKind.kind) {
    case KeyKindTag.Ident:
    case KeyKindTag.String:
    case KeyKindTag.Number:
    case KeyKindTag.Private:
    case KeyKindTag.ComputedString:
    case KeyKindTag.ComputedNumber:
      return keyKind.value;
    default:
      unreachable();
  }
}

export function getValueOfKeyKind_2(keyKind: KeyKind): Expr {
  switch (keyKind.kind) {
    case KeyKindTag.Computed:
      return keyKind.value;
    default:
      unreachable();
  }
}

export function optionDeclFuncEq(self: Func | null, other: Func | null): boolean {
  "use inline";
  return self === null || other === null ? self === null && other === null : self.eq(other);
}

export function optionDeclFuncHash(self: Func | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) self.hash(other);
}

export const enum FnBodyKind {
  /** An overload, an ambient or abstract declaration, a signature. */
  None,
  Block,
  /** An arrow function's expression body. */
  Expr,
}
export type FnBody =
  | { readonly kind: FnBodyKind.None }
  | { readonly kind: FnBodyKind.Block; readonly value: List<Stmt> }
  | { readonly kind: FnBodyKind.Expr; readonly value: Expr };

/**
 * The name of a member of a class, an interface, a type literal, an object literal, an object
 * pattern or an enum.
 */
export class Key implements Value {
  constructor(
    readonly kind: KeyKind,
    readonly start: u32,
    /** True for a JSX attribute name. */
    readonly isJsx: boolean,
  ) {}

  static new(file: File, key: PropKey, nameKind: NameKind, start: u32): Key | null {
    if (
      start >= file.hir.text.length ||
      (start < file.hir.text.length &&
        (file.hir.text[start] === ch('"') ||
          file.hir.text[start] === ch("'") ||
          (file.hir.text[start] >= ch("0") && file.hir.text[start] <= ch("9"))))
    )
      return Key.newSlow(file, key, nameKind, start);
    if (key.kind === PropKeyKind.Name && nameKind === NameKind.Identifier) {
      const name = key.value;
      return new Key({ kind: KeyKindTag.Ident, value: astName(file, name) }, start, false);
    }
    return Key.newSlow(file, key, nameKind, start);
  }

  static newSlow(file: File, key: PropKey, nameKind: NameKind, start: u32): Key | null {
    "use noinline";
    let kind: KeyKind;
    switch (key.kind) {
      case PropKeyKind.None: {
        const unnamed = keyKindFromUnnamed(file, start);
        if (unnamed === null) return null;
        kind = unnamed;
        break;
      }
      case PropKeyKind.Private: {
        const name = key.value;
        kind = { kind: KeyKindTag.Private, value: privateName(file, name) };
        break;
      }
      case PropKeyKind.Computed:
        kind = { kind: KeyKindTag.Computed, value: Expr.new(file, key.value) };
        break;
      case PropKeyKind.Name: {
        const name = key.value;
        const name2 = astName(file, name);
        switch (nameKind) {
          case NameKind.Identifier:
            if (start < file.hir.text.length && (file.hir.text[start] === 34 || file.hir.text[start] === 39)) {
              // The HIR marks the string keys of `with { "type": "json" }` as identifiers.
              kind = { kind: KeyKindTag.String, value: name2 };
              break;
            }
            if (start < file.hir.text.length && isAsciiDigit(file.hir.text[start])) {
              kind = keyKindFromBigint(file, start) ?? { kind: KeyKindTag.Ident, value: name2 };
              break;
            }
            kind = { kind: KeyKindTag.Ident, value: name2 };
            break;
          case NameKind.Jsx:
            kind = { kind: KeyKindTag.Ident, value: name2 };
            break;
          case NameKind.StringLiteral:
            kind = { kind: KeyKindTag.String, value: name2 };
            break;
          case NameKind.NumericLiteral:
            kind = { kind: KeyKindTag.Number, value: name2 };
            break;
          case NameKind.ComputedString:
            kind = { kind: KeyKindTag.ComputedString, value: name2 };
            break;
          default:
            kind = { kind: KeyKindTag.ComputedNumber, value: name2 };
            break;
        }
        break;
      }
    }
    return new Key(kind, start, nameKind === NameKind.Jsx);
  }

  /** True if it's written in brackets. */
  isComputed(): boolean {
    "use inline";
    const kind = this.kind;
    if (kind.kind === KeyKindTag.Computed || kind.kind === KeyKindTag.ComputedString || kind.kind === KeyKindTag.ComputedNumber)
      return true;
    return false;
  }

  isPrivate(): boolean {
    "use inline";
    if (this.kind.kind === KeyKindTag.Private) return true;
    return false;
  }

  /**
   * The property's name, or `null` if finding it would take evaluating an expression. The name of `#a` includes the
   * `#`.
   */
  getName(): Name | null {
    const kind = this.kind;
    switch (kind.kind) {
      case KeyKindTag.Ident:
        return kind.value;
      case KeyKindTag.String:
        return kind.value;
      case KeyKindTag.Number:
        return kind.value;
      case KeyKindTag.Private:
        return kind.value;
      case KeyKindTag.ComputedString:
        return kind.value;
      case KeyKindTag.ComputedNumber:
        return kind.value;
      case KeyKindTag.Computed:
        return null;
    }
  }

  /** True if the property is named `name`. */
  is(name: string): boolean {
    "use inline";
    return this.getName()?.is(name) === true;
  }

  /** Fast path for a plain ASCII name, which most keys are. */
  spanOfAsciiName(file: File): LintSpanSpan | null {
    "use inline";
    if (this.kind.kind === KeyKindTag.Ident && !this.isJsx) {
      if (this.start > file.hir.text.length) return null;
      const len = asciiNameLen(cut(file.hir.text, this.start));
      if (len === null) return null;
      return LintSpanSpan.new(this.start, (this.start + (len >>> 0)) >>> 0);
    }
    return null;
  }

  /** Excludes the brackets. This is the range of ESLint's `key`. */
  innerSpan(file: File): LintSpanSpan {
    const span = this.spanOfAsciiName(file);
    if (span !== null) return span;
    return this.innerSpanSlow(file);
  }

  innerSpanSlow(file: File): LintSpanSpan {
    "use noinline";
    const text = file.hir.text;
    const kind = this.kind;
    if (kind.kind === KeyKindTag.Computed) return kind.value.span();
    if (kind.kind === KeyKindTag.ComputedString || kind.kind === KeyKindTag.ComputedNumber) {
      const literal = skipTrivia(text, (this.start + 1) >>> 0);
      const rest = literal <= text.length ? cut(text, literal) : NOTHING;
      return LintSpanSpan.new(literal, (literal + (tokenLen(rest) >>> 0)) >>> 0);
    }
    return this.spanSlow(file);
  }

  /** Includes the brackets or quotes. */
  span(file: File): LintSpanSpan {
    const span = this.spanOfAsciiName(file);
    if (span !== null) return span;
    return this.spanSlow(file);
  }

  spanSlow(file: File): LintSpanSpan {
    "use noinline";
    const text = file.hir.text;
    const kind = this.kind;
    let end: u32;
    if (kind.kind === KeyKindTag.Computed) {
      end = (skipTrivia(text, kind.value.outerSpan().end) + 1) >>> 0;
    } else if (kind.kind === KeyKindTag.ComputedString || kind.kind === KeyKindTag.ComputedNumber) {
      const literal = skipTrivia(text, (this.start + 1) >>> 0);
      const rest = literal <= text.length ? cut(text, literal) : NOTHING;
      end = (skipTrivia(text, (literal + (tokenLen(rest) >>> 0)) >>> 0) + 1) >>> 0;
    } else if (this.isJsx) {
      const textEnd = jsxIdentifierEnd(text, this.start);
      const colon = skipTrivia(text, textEnd);
      if (colon < text.length && text[colon] === ch(":")) end = jsxIdentifierEnd(text, skipTrivia(text, (colon + 1) >>> 0));
      else end = textEnd;
    } else {
      const rest = this.start <= text.length ? cut(text, this.start) : NOTHING;
      end = (this.start + (tokenLen(rest) >>> 0)) >>> 0;
    }
    return LintSpanSpan.new(this.start, end);
  }
}

export const enum KeyKindTag {
  /** `a`. In JSX also `a-b` and `a:b`. */
  Ident,
  /** `"a"`. The name is the string's value. */
  String,
  /** `0`, `1e3`, `0x10`, `1n`. The name is the number as `String(n)` formats it. */
  Number,
  /** `#a`. The name includes the `#`. */
  Private,
  /** `["a"]`, `` `a` ``. The name is the string's value. */
  ComputedString,
  /** `[0]`. The name is the number as `String(n)` formats it. */
  ComputedNumber,
  /** `[e]`, where `e` isn't a bare string or number. */
  Computed,
}
export type KeyKind =
  | { readonly kind: KeyKindTag.Ident; readonly value: Name }
  | { readonly kind: KeyKindTag.String; readonly value: Name }
  | { readonly kind: KeyKindTag.Number; readonly value: Name }
  | { readonly kind: KeyKindTag.Private; readonly value: Name }
  | { readonly kind: KeyKindTag.ComputedString; readonly value: Name }
  | { readonly kind: KeyKindTag.ComputedNumber; readonly value: Name }
  | { readonly kind: KeyKindTag.Computed; readonly value: Expr };

/** For a `bigint` key the HIR stores no name, or in a binding pattern the literal's source text. */
function keyKindFromBigint(file: File, start: u32): KeyKind | null {
  "use noinline";
  if (start > file.hir.text.length) return null;
  const rest = cut(file.hir.text, start);
  const to = tokenLen(rest);
  if (to > rest.length) return null;
  const literal = cut(rest, 0, to);
  if (rest.length === 0) return null;
  return isAsciiDigit(rest[0]) && endsWithText(literal, "n")
    ? { kind: KeyKindTag.Number, value: astName(file, file.atoms.intern(decimalDigits(literal).bytes())) }
    : null;
}

/** The HIR also stores no name for a `#name` outside a class, since it declares nothing. */
function keyKindFromUnnamed(file: File, start: u32): KeyKind | null {
  "use noinline";
  if (start > file.hir.text.length) return null;
  const rest = cut(file.hir.text, start);
  if (rest.length === 0) return null;
  if (rest[0] === ch("#")) {
    const to = tokenLen(rest);
    if (to > rest.length) return null;
    return { kind: KeyKindTag.Private, value: intern(file, cut(rest, 0, to)) };
  }
  return keyKindFromBigint(file, start);
}

/** `Key.isComputed` for the HIR's `key` and `nameKind`, without building a `Key`. */
export function isComputed(key: PropKey, nameKind: NameKind): boolean {
  "use inline";
  switch (key.kind) {
    case PropKeyKind.Computed:
      return true;
    case PropKeyKind.Name:
      if (nameKind === NameKind.ComputedString || nameKind === NameKind.ComputedNumber) return true;
      return false;
    case PropKeyKind.None:
    case PropKeyKind.Private:
      return false;
  }
}

/**
 * The length of the identifier at the start of `text`, or `null` unless it and the byte after it are ASCII and not a
 * `\\`. Same answer as `tokenLen`, without checking for the other kinds of token.
 */
function asciiNameLen(text: Bytes): usize | null {
  if (text.length === 0) return null;
  const b = text[0];
  if (!(arrayBitSetHas(PART, b) && !isAsciiDigit(b))) return null;
  let count = 0;
  for (const item of text) {
    if (!arrayBitSetHas(PART, item)) break;
    count++;
  }
  if (count < text.length && (text[count] === ch("\\") || text[count] >= 128)) return null;
  return count;
}

const PART: Lasting<u64[]> = arrayBitSetWithRange(
  arrayBitSetWithRange(arrayBitSetWithRange(arrayBitSetOf(letters("_$")), ch("0"), ch("9")), ch("A"), ch("Z")),
  ch("a"),
  ch("z"),
);

/** The value of the `bigint` literal `raw` in decimal. */
function decimalDigits(raw: Bytes): Buf {
  const digits = stripSuffix(raw, "n") ?? raw;
  let radix: u32;
  let digits2: Bytes;
  if (digits.length >= 2 && digits[0] === ch("0") && (digits[1] === ch("x") || digits[1] === ch("X"))) {
    const rest = cut(digits, 2);
    radix = 16;
    digits2 = rest;
  } else if (digits.length >= 2 && digits[0] === ch("0") && (digits[1] === ch("o") || digits[1] === ch("O"))) {
    const rest = cut(digits, 2);
    radix = 8;
    digits2 = rest;
  } else if (digits.length >= 2 && digits[0] === ch("0") && (digits[1] === ch("b") || digits[1] === ch("B"))) {
    const rest = cut(digits, 2);
    radix = 2;
    digits2 = rest;
  } else {
    radix = 10;
    digits2 = digits;
  }
  const decimal = pinned(Buf.of(INIT_TABLE));
  // Least significant digit first.
  for (const digit of digits2) {
    const digit2 = toDigit(digit, radix);
    if (digit2 === null) continue;
    let carry: u32 = digit2;
    for (let i = 0; i < decimal.length; i++) {
      const value = ((Math.imul(decimal.room[i], radix) >>> 0) + carry) >>> 0;
      decimal.room[i] = value % 10;
      carry = Math.trunc(value / 10);
    }
    while (carry > 0) {
      decimal.push(carry % 10);
      carry = Math.trunc(carry / 10);
    }
  }
  while (decimal.length > 1 && decimal.length > 0 && decimal.room[decimal.length - 1] === 0) if (decimal.length > 0) decimal.pop();
  const all = pinned(new Buf());
  all.reserve(decimal.length);
  for (let i = decimal.length - 1; i >= 0; i--) all.push((ch("0") + decimal.room[i]) & 255);
  return all.moved();
}

/**
 * The `a` and `b` of the JSX name `a:b` starting at `start`, which are the `namespace` and `name` of ESLint's
 * `JSXNamespacedName`. `null` if the name has no colon.
 */
export function jsxNamespaceAndName(self: File, start: u32): [LintSpanSpan, LintSpanSpan] | null {
  const text = self.hir.text;
  const namespace = LintSpanSpan.new(start, jsxIdentifierEnd(text, start));
  const colon = skipTrivia(text, namespace.end);
  if (!(colon < text.length && text[colon] === ch(":"))) return null;
  const name = skipTrivia(text, (colon + 1) >>> 0);
  return [namespace, LintSpanSpan.new(name, jsxIdentifierEnd(text, name))];
}

/** The end of the JSX identifier that starts at `at`. It can contain `-`. */
function jsxIdentifierEnd(text: Bytes, at: u32): u32 {
  let rest: Bytes = at <= text.length ? cut(text, at) : NOTHING;
  let end: u32 = at;
  // In oxc's lexer, an escape after a `-` ends the name.
  let isPastDash: boolean = false;
  for (;;) {
    if (rest.length < 1) break;
    const b = rest[0];
    const after = cut(rest, 1);
    if (!!(b === ch("\\") && isPastDash)) break;
    if (!(isAsciiAlphanumeric(b) || b === 95 || b === 36 || b === 45 || b === 92 || (b >= 128 && jsWhitespaceLen(rest) === 0))) break;
    isPastDash ||= b === ch("-");
    // `\u{61}`. Only oxc accepts an escape here.
    let inBraces: usize;
    if (b === ch("\\") && after.length >= 2 && after[0] === ch("u") && after[1] === ch("{")) {
      const index = indexOfCharUsize(after, ch("}"));
      inBraces = index !== null ? index + 1 : 0;
    } else {
      inBraces = 0;
    }
    rest = cut(after, inBraces);
    end = (end + ((1 + (inBraces >>> 0)) >>> 0)) >>> 0;
  }
  return end;
}

/** A class declaration or expression. Like a `Func`, it belongs to its `Class.owner`. */
export class Class implements Value {
  constructor(
    readonly file: File,
    readonly id: ClassId,
  ) {}

  eq(other: Class): boolean {
    return this.eq2(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  index(): u32 {
    return this.id;
  }

  spannedSpan(): LintSpanSpan {
    return this.span();
  }

  row(): Row {
    "use inline";
    const row = (it: Class): Row => ({ kind: RowKind.Class, value: it.id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: Class): File => it.file;
    return file(this);
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  locateForType(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(rowForType(this)), file);
  }

  /** `services.getTypeAtLocation(node)` */
  typeAtLocation(): Type {
    return this.locateForType(fileOf(this)).getTypeAtLocation();
  }

  /** `services.esTreeNodeToTSNodeMap.get(node)` */
  tsNode(): TsNode {
    return this.locate(fileOf(this));
  }

  /** The `B` and `C` of `declare class A mixins B, C`. */
  flowMixins(): List<TypeNode> {
    const raw = this.tryRaw();
    const list = raw !== null ? raw.otherImplements : EMPTY_ID_LIST;
    return List.ids<TypeNode, TypeNodeId>(this.file, list);
  }

  /**
   * True if it's a node in the tree, as opposed to an element of a HIR vector that isn't reachable from the
   * file or that's synthesized from a JSDoc comment.
   */
  isInTree(): boolean {
    const { id: i, file } = this;
    return (
      !(
        i >= file.bound.classOwner.length ||
        (i < file.bound.classOwner.length &&
          file.bound.classOwner[i].kind === ClassOwnerKind.Stmt &&
          getValueOfClassOwner(file.bound.classOwner[i]) === STMT_ID_NONE)
      ) && !this.isSynthetic()
    );
  }

  raw(): Pinned<SemaHirClass> {
    return this.file.hir.classes[this.id];
  }

  getName(): Ident | null {
    "use inline";
    return identIfSome(this.file, this.raw().name, this.raw().namePos);
  }

  /** `ABSTRACT`, `AMBIENT`, `EXPORT`, `DEFAULT` */
  flags(): Flags {
    return this.raw().flags;
  }

  typeParams(): List<TypeParam> {
    "use inline";
    return List.run<TypeParam, TypeParamId>(this.file, this.raw().typeParams);
  }

  /** The `B` of `extends B<Args>`. */
  extends(): Expr | null {
    return Expr.some(this.file, this.raw().extends_);
  }

  /** The `Args` of `extends B<Args>`. */
  extendsArgs(): List<TypeNode> {
    "use inline";
    return List.ids<TypeNode, TypeNodeId>(this.file, this.raw().extendsArgs);
  }

  implements(): List<TypeNode> {
    "use inline";
    return List.ids<TypeNode, TypeNodeId>(this.file, this.raw().implements_);
  }

  members(): List<Member> {
    "use inline";
    return List.run<Member, MemberId>(this.file, this.raw().members);
  }

  static new(file: File, id: ClassId): Class {
    return new Class(file, id);
  }

  /** Keywords and decorators, in source order. */
  modifiers(): List<Modifier> {
    "use inline";
    return List.run<Modifier, ModifierId>(this.file, this.raw().modifiers);
  }

  start(): u32 {
    return this.raw().start;
  }

  /** Its `Stmt` or `Expr`. */
  owner(): Node {
    const at = this.id;
    const classOwner = at < this.file.bound.classOwner.length ? this.file.bound.classOwner[at] : null;
    if (classOwner !== null && classOwner.kind === ClassOwnerKind.Expr) {
      const e = classOwner.value;
      return { kind: NodeKind.Expr, value: Expr.new(this.file, e) };
    }
    if (classOwner !== null && classOwner.kind === ClassOwnerKind.Stmt) {
      const s = classOwner.value;
      return { kind: NodeKind.Stmt, value: Stmt.new(this.file, s) };
    }
    return { kind: NodeKind.File, value: this.file };
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq2(other: Class): boolean {
    return this.id === other.id;
  }

  /** Starts at its first token, which can be a decorator or a modifier. */
  span(): LintSpanSpan {
    const at = this.id;
    const classOwner = at < this.file.bound.classOwner.length ? this.file.bound.classOwner[at] : null;
    const end =
      classOwner !== null && classOwner.kind === ClassOwnerKind.Expr
        ? classOwner.value < this.file.hir.exprs.length
          ? this.file.hir.exprs[classOwner.value].end
          : 0
        : classOwner !== null && classOwner.kind === ClassOwnerKind.Stmt
          ? classOwner.value < this.file.hir.stmts.length
            ? this.file.hir.stmts[classOwner.value].loc.end
            : 0
          : 0;
    return LintSpanSpan.new(this.raw().start, Math.max(end, this.raw().start));
  }

  /**
   * The range of ESLint's `ClassDeclaration` or `ClassExpression`, which excludes `export`, `export default` and any
   * decorators before them.
   */
  estreeSpan(): LintSpanSpan {
    "use inline";
    const owner = this.owner();
    if (owner.kind === NodeKind.Stmt) return owner.value.spanWithoutExport();
    return this.span();
  }

  hash2(state: Pinned<FxHasher>): void {
    u32Hash(this.id, state);
  }

  /** The `class` keyword. */
  keywordSpan(): LintSpanSpan {
    const last = this.modifiers().last(Modifier);
    const start = last !== null ? skipTrivia(this.file.hir.text, last.span().end) : this.raw().start;
    return LintSpanSpan.new(start, (start + ("class".length >>> 0)) >>> 0);
  }

  static fromRaw(file: File, id: u32): Class {
    return Class.new(file, id);
  }

  /** The `{ .. }` around the members. */
  bodySpan(): LintSpanSpan {
    // The last thing before the `{`.
    const implements2 = this.implements().last(TypeNode);
    const x = implements2 !== null ? implements2.span().end : null;
    let x2: u32 | null;
    if (x !== null) {
      x2 = x;
    } else {
      const flowMixins = this.flowMixins().last(TypeNode);
      x2 = flowMixins !== null ? flowMixins.span().end : null;
    }
    let x3: u32 | null;
    if (x2 !== null) {
      x3 = x2;
    } else {
      const angleBracketsSpan = this.extendsArgs().angleBracketsSpan();
      x3 = angleBracketsSpan !== null ? angleBracketsSpan.end : null;
    }
    let x4: u32 | null;
    if (x3 !== null) {
      x4 = x3;
    } else {
      const extends2 = this.extends();
      x4 = extends2 !== null ? extends2.outerSpan().end : null;
    }
    let x5: u32 | null;
    if (x4 !== null) {
      x5 = x4;
    } else {
      const angleBracketsSpan2 = this.typeParams().angleBracketsSpan2();
      x5 = angleBracketsSpan2 !== null ? angleBracketsSpan2.end : null;
    }
    let x6: u32 | null;
    if (x5 !== null) {
      x6 = x5;
    } else {
      const name = this.getName();
      x6 = name !== null ? name.span().end : null;
    }
    const headEnd = x6 ?? this.keywordSpan().end;
    const text = this.file.hir.text;
    let start: u32 = skipTrivia(text, headEnd);
    // `class A extends B, {}`: TypeScript's parser accepts the comma and its checker reports it.
    if (start < text.length && text[start] === ch(",")) start = skipTrivia(text, (start + 1) >>> 0);
    return LintSpanSpan.new(start, this.span().end);
  }

  static countIn(file: File): u32 {
    return file.hir.classes.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  tryRaw(): Pinned<SemaHirClass> | null {
    "use inline";
    const at = this.id;
    return at < this.file.hir.classes.length ? this.file.hir.classes[at] : null;
  }

  symbol(): SemanticSymbol | null {
    "use inline";
    return SemanticSymbol.declaredBy(this.file, { kind: DeclKind.Class, value: this.id });
  }

  /** The scope of its type parameters, heritage and members. */
  scope(): Scope | null {
    const all = scopeTree(this.file).scopeOfClass;
    const at = this.id;
    if (at >= all.length) return null;
    const scope = all.room[at];
    return scope !== NONE ? Scope.new(this.file, scope) : null;
  }
}

/** `A = init` */
export class EnumMember implements Value {
  constructor(
    readonly file: File,
    readonly id: EnumMemberId,
  ) {}

  spannedSpan(): LintSpanSpan {
    return this.span();
  }

  packedNode(): Packed | null {
    return new Packed(Tag.EnumMember, this.id);
  }

  row(): Row {
    "use inline";
    const row = (it: EnumMember): Row => ({ kind: RowKind.EnumMember, value: it.id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: EnumMember): File => it.file;
    return file(this);
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  /** `services.esTreeNodeToTSNodeMap.get(node)` */
  tsNode(): TsNode {
    return this.locate(fileOf(this));
  }

  /**
   * True if it's a node in the tree, as opposed to an element of a HIR vector that isn't reachable from the
   * file or that's synthesized from a JSDoc comment.
   */
  isInTree(): boolean {
    "use inline";
    return this.id < this.file.hir.enumMembers.length && !this.isSynthetic();
  }

  static new(file: File, id: EnumMemberId): EnumMember {
    return new EnumMember(file, id);
  }

  /** The node's source text. */
  text(): Bytes {
    return slice(this.file, this.span());
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq(other: EnumMember): boolean {
    return this.id === other.id;
  }

  static fromRaw(file: File, id: u32): EnumMember {
    return EnumMember.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.enumMembers.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: EnumMemberId): EnumMember | null {
    "use inline";
    return id < file.hir.enumMembers.length ? EnumMember.new(file, id) : null;
  }

  raw(): HirEnumMember {
    return this.file.hir.enumMembers[this.id];
  }

  key(): Key | null {
    const raw = this.raw();
    const key: PropKey = exprIdIsSome(raw.computedName)
      ? { kind: PropKeyKind.Computed, value: raw.computedName }
      : { kind: PropKeyKind.Name, value: raw.name };
    return Key.new(this.file, key, raw.nameKind, raw.pos);
  }

  /** The `e` of a `KeyKind.Computed` key. */
  computedKey(): Expr | null {
    "use inline";
    const name = this.raw().computedName;
    return exprIdIsSome(name) ? Expr.new(this.file, name) : null;
  }

  init(): Expr | null {
    return Expr.some(this.file, this.raw().init);
  }

  span(): LintSpanSpan {
    "use inline";
    return LintSpanSpan.new(this.raw().pos, this.raw().loc.end);
  }

  /** The `Stmt` of the enum. */
  parent(): Node {
    "use inline";
    return nodeParent({ kind: NodeKind.EnumMember, value: this });
  }
}

/** `local as exported`, `local`, `type local` */
export class ExportSpec implements Value {
  constructor(
    readonly file: File,
    readonly id: ExportSpecId,
  ) {}

  spannedSpan(): LintSpanSpan {
    return this.span();
  }

  row(): Row {
    "use inline";
    const row = (it: ExportSpec): Row => ({ kind: RowKind.ExportSpec, value: it.id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: ExportSpec): File => it.file;
    return file(this);
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  /** `services.esTreeNodeToTSNodeMap.get(node)` */
  tsNode(): TsNode {
    return this.locate(fileOf(this));
  }

  /**
   * True if it's a node in the tree, as opposed to an element of a HIR vector that isn't reachable from the
   * file or that's synthesized from a JSDoc comment.
   */
  isInTree(): boolean {
    "use inline";
    return this.id < this.file.hir.exportSpecs.length && !this.isSynthetic();
  }

  static new(file: File, id: ExportSpecId): ExportSpec {
    return new ExportSpec(file, id);
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq(other: ExportSpec): boolean {
    return this.id === other.id;
  }

  static fromRaw(file: File, id: u32): ExportSpec {
    return ExportSpec.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.exportSpecs.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: ExportSpecId): ExportSpec | null {
    "use inline";
    return id < file.hir.exportSpecs.length ? ExportSpec.new(file, id) : null;
  }

  raw(): HirExportSpec {
    return this.file.hir.exportSpecs[this.id];
  }

  local(): Ident {
    "use inline";
    return ident(this.file, this.raw().local, this.raw().localPos);
  }

  exported(): Ident {
    "use inline";
    return ident(this.file, this.raw().exported, this.raw().pos);
  }

  /** True if it has an `as`. */
  isRenamed(): boolean {
    "use inline";
    return this.raw().localPos !== this.raw().pos;
  }

  /** `{ type a }` */
  isTypeOnly(): boolean {
    return this.raw().typeOnly;
  }

  export(): Export {
    return Export.new(this.file, this.raw().export_);
  }

  span(): LintSpanSpan {
    "use inline";
    return LintSpanSpan.new(this.raw().start, this.raw().end);
  }
}

/**
 * Anything with parameters and a return type: a function declaration or expression, an arrow
 * function, a method, an accessor, a constructor, a static block, a signature, a function
 * type.
 *
 * It isn't a separate node in the source. It belongs to its `Func.owner`, which is a `Stmt`, an `Expr`, a
 * `Member` or a `TypeNode`.
 */
export class Func implements Value {
  constructor(
    readonly file: File,
    readonly id: FnId,
  ) {}

  index(): u32 {
    return this.id;
  }

  raw(): HirFunc {
    return this.file.hir.fns[this.id];
  }

  kind(): FnKind {
    return this.raw().kind;
  }

  /** `ASYNC`, `GENERATOR`, and the declaration's modifiers. */
  flags(): Flags {
    "use inline";
    if (hasSyntheticNodes(this.file)) return this.sourceFlags();
    return this.raw().flags;
  }

  sourceFlags(): Flags {
    "use noinline";
    const owner = this.owner();
    if (owner.kind === NodeKind.Member) {
      const member = owner.value;
      return sourceFlags(this.file, this.raw().flags, member.modifiers());
    }
    return this.raw().flags;
  }

  spannedSpan(): LintSpanSpan {
    return this.span();
  }

  isAsync(): boolean {
    "use inline";
    return (this.flags() & FLAGS_ASYNC) !== 0 || (this.kind() === FnKind.Constructor && this.isAsyncConstructor());
  }

  /** The HIR doesn't flag the `async` in `static async constructor() {}`. */
  isAsyncConstructor(): boolean {
    "use noinline";
    const owner = this.owner();
    if (owner.kind === NodeKind.Member) {
      const member = owner.value;
      if (member.modifiers().some(Modifier, modifier => modifier.flag() === FLAGS_ASYNC)) return true;
    }
    return false;
  }

  isGenerator(): boolean {
    "use inline";
    return (this.flags() & FLAGS_GENERATOR) !== 0;
  }

  isArrow(): boolean {
    return this.kind() === FnKind.Arrow;
  }

  /**
   * The name of a function declaration or expression. A method's name is its owner's `Member.key` or
   * `Prop.key`.
   */
  getName(): Ident | null {
    const kind = this.kind();
    if (kind === FnKind.Decl || kind === FnKind.Expr) return identIfSome(this.file, this.raw().name, this.raw().namePos);
    return null;
  }

  typeParams(): List<TypeParam> {
    "use inline";
    return List.run<TypeParam, TypeParamId>(this.file, this.raw().typeParams);
  }

  /** Excludes the `this` parameter. */
  params(): List<Param> {
    "use inline";
    return List.run<Param, ParamId>(this.file, this.raw().params);
  }

  row(): Row {
    "use inline";
    const row = (it: Func): Row => ({ kind: RowKind.Fn, value: it.id });
    return row(this);
  }

  /** `this: T`, which always comes first. */
  thisParam(): Param | null {
    "use inline";
    const some = Param.some(this.file, this.raw().thisParam);
    return some !== null && !some.isSynthetic() ? some : null;
  }

  fileOf(): File {
    "use inline";
    const file = (it: Func): File => it.file;
    return file(this);
  }

  returnType(): TypeNode | null {
    return TypeNode.inSource(this.file, this.raw().ret);
  }

  body(): FnBody {
    const body2 = this.raw().body;
    switch (body2.kind) {
      case SemaHirFnBodyKind.None:
        return { kind: FnBodyKind.None };
      case SemaHirFnBodyKind.Block: {
        const statements = body2.value;
        return { kind: FnBodyKind.Block, value: List.ids<Stmt, StmtId>(this.file, statements) };
      }
      case SemaHirFnBodyKind.Expr: {
        const e = body2.value;
        return { kind: FnBodyKind.Expr, value: Expr.new(this.file, e) };
      }
    }
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  locateForType(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(rowForType(this)), file);
  }

  hasBody(): boolean {
    return this.raw().body.kind !== SemaHirFnBodyKind.None;
  }

  /**
   * TypeScript's `NodeFlags.HasImplicitReturn` for a block body: the binder's flow reaches the end of the block.
   * tsgolint's rules use this where ESLint's use `Func.isEndReachable`.
   */
  hasImplicitReturn(): boolean {
    "use inline";
    const at = this.id;
    const info = at < this.file.bound.fns.length ? this.file.bound.fns[at] : null;
    return info !== null && info.end !== UNREACHABLE;
  }

  /** The statements of a block body. */
  bodyStatements(): List<Stmt> | null {
    "use inline";
    const body = this.body();
    if (body.kind === FnBodyKind.Block) return body.value;
    return null;
  }

  /** The `{ .. }` of a block body. */
  bodySpan(): LintSpanSpan | null {
    if (this.raw().body.kind !== SemaHirFnBodyKind.Block) return null;
    const kind = this.kind();
    let start: u32;
    if (kind === FnKind.StaticBlock) {
      start = this.raw().anchor;
    } else {
      const starts = this.file.hir.bodyStarts;
      const result = searchBy(starts, x => {
        return orderOf(x[0], this.id);
      });
      if (!!(result instanceof ThrownUsize)) return null;
      start = starts[result][1];
    }
    return LintSpanSpan.new(start, this.span().end);
  }

  toTsNode(): TsNode {
    return this.tsNode();
  }

  /** `services.getTypeAtLocation(node)` */
  typeAtLocation(): Type {
    return this.locateForType(fileOf(this)).getTypeAtLocation();
  }

  /**
   * True if execution can reach the end of the body. It's what ESLint's rules get from
   * `isAnySegmentReachable(currentSegments)` when they leave the function.
   *
   * It only looks at this function's statements, at a few instructions each, and doesn't run the
   * analysis.
   */
  isEndReachable(): boolean {
    const reach = this.file.lazy.codePaths.reach;
    if (reach !== null) return !this.hasBody() || reach.isFnEndReachable(this);
    return isEndReachable({ kind: NodeKind.Func, value: this }, null);
  }

  /** `services.esTreeNodeToTSNodeMap.get(node)` */
  tsNode(): TsNode {
    return this.locate(fileOf(this));
  }

  /** The position of the parameter list's `(`. `null` for an arrow function, which may not have one. */
  openParen(): u32 | null {
    return !this.isArrow() && this.kind() !== FnKind.StaticBlock ? this.raw().anchor : null;
  }

  /** The `=>` of an arrow function. */
  arrowSpan(): LintSpanSpan | null {
    "use inline";
    const at = this.raw().anchor;
    return this.isArrow() ? LintSpanSpan.new(at, (at + 2) >>> 0) : null;
  }

  /**
   * Analyzes only this function and the functions nested in it. Returns, in order, the events
   * that code path listeners would get, interleaved with the nodes in it whose kinds are in
   * `enter` and `exit`, which is what `Rule.enter` and
   * `Rule.exit` would be called with.
   *
   * For a rule that can tell from the syntax which few functions it has to look at.
   */
  codePathSteps<U>(enter: U, exit: ExprTag, from2: (tags: U) => Wide): Steps {
    "use inline";
    return stepsOf({ kind: NodeKind.Func, value: this }, from2(enter), nodeTagsFromHirExprTag(exit), false);
  }

  /**
   * Analyzes only this function and the functions nested in it. Returns, in order, the events
   * that code path listeners would get, interleaved with the nodes in it whose kinds are in
   * `enter` and `exit`, which is what `Rule.enter` and
   * `Rule.exit` would be called with.
   *
   * For a rule that can tell from the syntax which few functions it has to look at.
   */
  codePathStepsLasting(enter: Wide, exit: Lasting<ExprTag[]>): Steps {
    return stepsOf({ kind: NodeKind.Func, value: this }, enter, nodeTagsFrom_1293(exit, nodeTagsFromHirExprTag), false);
  }

  /** The node it belongs to. */
  owner(): Node {
    const { file, id: at } = this;
    const fnOwner = at < file.bound.fns.length ? file.bound.fns[at].owner : null;
    if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Expr) return { kind: NodeKind.Expr, value: Expr.new(file, fnOwner.value) };
    if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Stmt) return { kind: NodeKind.Stmt, value: Stmt.new(file, fnOwner.value) };
    if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Member) return { kind: NodeKind.Member, value: Member.new(file, fnOwner.value) };
    if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Type) return { kind: NodeKind.Type, value: TypeNode.new(file, fnOwner.value) };
    return { kind: NodeKind.File, value: file };
  }

  /** The enclosing function. */
  enclosing(): Func | null {
    "use inline";
    const at = this.id;
    if (at >= this.file.bound.fns.length) return null;
    return Func.some(this.file, this.file.bound.fns[at].enclosing);
  }

  /**
   * From its first token, which can be a modifier or a decorator, to its end. A method's or accessor's span starts
   * where the member starts. See also `Func.spanFromParams`.
   */
  span(): LintSpanSpan {
    const owner = this.owner();
    let end: u32;
    switch (owner.kind) {
      case NodeKind.File:
        end = this.raw().start;
        break;
      case NodeKind.Expr:
        end = owner.value.span().end;
        break;
      case NodeKind.Stmt:
        end = owner.value.span().end;
        break;
      case NodeKind.Member:
        end = owner.value.span().end;
        break;
      default:
        end = nodeSpan(owner).end;
    }
    return LintSpanSpan.new(this.raw().start, end);
  }

  /**
   * Starts at the type parameters or the `(`. For a method or an accessor, this is the range of ESLint's
   * `FunctionExpression`, the `value` of the `MethodDefinition` or `Property`.
   */
  spanFromParams(): LintSpanSpan {
    "use inline";
    return LintSpanSpan.new(this.startOfParams(), this.span().end);
  }

  /**
   * True if it's a node in the tree, as opposed to an element of a HIR vector that isn't reachable from the
   * file or that's synthesized from a JSDoc comment.
   */
  isInTree(): boolean {
    const { id: i, file } = this;
    return i < file.bound.fns.length && file.bound.fns[i].owner.kind !== FnOwnerKind.None && !this.isSynthetic();
  }

  /** The position of the type parameters' `<`, or of the `(` if there are none. */
  startOfParams(): u32 {
    const first = this.typeParams().first(TypeParam);
    if (first !== null) return Math.max(endOfTokenBefore(this.file, first.span().start) - 1, 0);
    return this.raw().anchor;
  }

  /**
   * The range of ESLint's node for it:
   * - a `FunctionDeclaration` or a `TSDeclareFunction`: the statement without `export` and
   *   `export default`,
   * - a `FunctionExpression` or an `ArrowFunctionExpression`: the expression,
   * - the `FunctionExpression` or `TSEmptyBodyFunctionExpression` that is the `value` of a
   *   method, an accessor or a constructor: `Func.spanFromParams`,
   * - a signature, a static block or a function type: the member or the type.
   */
  estreeSpan(): LintSpanSpan {
    const owner = this.owner();
    const kind = this.kind();
    if (owner.kind === NodeKind.Stmt) return owner.value.spanWithoutExport();
    if (
      owner.kind === NodeKind.Member &&
      (kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter || kind === FnKind.Constructor)
    ) {
      const member = owner.value;
      if (!member.isSignature()) return this.spanFromParams();
    }
    if (owner.kind === NodeKind.Expr && (kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter))
      return this.spanFromParams();
    if (owner.kind === NodeKind.Expr) return owner.value.span();
    return nodeSpan(owner);
  }

  /**
   * The position of the parameter list's `)`. `null` for an arrow function without parentheses and for a static
   * block.
   */
  closeParen(): u32 | null {
    const text = this.file.hir.text;
    const last = this.params().last(Param) ?? this.thisParam();
    const open = this.openParen();
    let x: u32;
    if (last !== null) {
      x = skipTrivia(text, last.span().end);
    } else if (last === null && open !== null) {
      x = skipTrivia(text, (open + 1) >>> 0);
    } else {
      if (last === null && open === null && this.isArrow()) {
        // `() => ..`, `<T>() => ..`, `async () => ..`
        const ty = this.returnType();
        const before = ty !== null ? ty.annotationSpan().start : this.raw().anchor;
        return Math.max(endOfTokenBefore(this.file, before) - 1, 0);
      }
      return null;
    }
    let at: u32 = x;
    if (at < text.length && text[at] === ch(",")) at = skipTrivia(text, (at + 1) >>> 0);
    const close = this.kind() === FnKind.IndexSignature ? ch("]") : ch(")");
    return at < text.length && text[at] === close ? at : null;
  }

  /**
   * The parameter list from `(` to `)`. For an arrow function without parentheses, the parameter. For an index
   * signature, the brackets.
   */
  paramsSpan(): LintSpanSpan | null {
    const close = this.closeParen();
    if (close === null) {
      const params = this.params().first(Param);
      return params !== null ? params.span() : null;
    }
    const open2 = this.openParen();
    let open: u32;
    if (open2 !== null) {
      open = open2;
    } else {
      this.thisParam();
      const iterator = this.params().intoIter();
      const thisParam = this.thisParam();
      const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
      const iterator2: Pinned<Iter<Param>> = this.params().intoIter();
      let found: Param | null = null;
      outer: {
        for (const param of params) {
          found = param;
          break outer;
        }
        for (let next: Param | null = iterator2.next(Param); next !== null; next = iterator2.next(Param)) {
          found = next;
          break outer;
        }
      }
      const first = found !== null ? found.span().start : close;
      open = Math.max(endOfTokenBefore(this.file, first) - 1, 0);
    }
    return LintSpanSpan.new(open, (close + 1) >>> 0);
  }

  /** `checker.getSignatureFromDeclaration(node)` */
  signature(): Signature | null {
    return this.tsNode().getSignatureFromDeclaration();
  }

  static new(file: File, id: FnId): Func {
    return new Func(file, id);
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq(other: Func): boolean {
    return this.id === other.id;
  }

  hash(state: Pinned<FxHasher>): void {
    u32Hash(this.id, state);
  }

  static fromRaw(file: File, id: u32): Func {
    return Func.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.fns.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: FnId): Func | null {
    "use inline";
    return id < file.hir.fns.length ? Func.new(file, id) : null;
  }

  tryRaw(): HirFunc | null {
    "use inline";
    const at = this.id;
    return at < this.file.hir.fns.length ? this.file.hir.fns[at] : null;
  }

  /** The symbol that a function declaration or a named function expression declares. */
  symbol(): SemanticSymbol | null {
    "use inline";
    return SemanticSymbol.declaredBy(this.file, { kind: DeclKind.Fn, value: this.id });
  }

  /**
   * The scope of its parameters and body. `null` for an index signature, and inside [what is not
   * visited](self#what-is-not-visited).
   */
  scope(): Scope | null {
    const all = scopeTree(this.file).scopeOfFn;
    const at = this.id;
    if (at >= all.length) return null;
    const scope = all.room[at];
    return scope !== NONE ? Scope.new(this.file, scope) : null;
  }
}

/** `imported as local`, `local`, `type local` */
export class ImportSpec implements Value {
  constructor(
    readonly file: File,
    readonly id: ImportSpecId,
  ) {}

  spannedSpan(): LintSpanSpan {
    return this.span();
  }

  packedNode(): Packed | null {
    "use inline";
    return new Packed(Tag.ImportSpec, this.id);
  }

  row(): Row {
    "use inline";
    const row = (it: ImportSpec): Row => ({ kind: RowKind.ImportSpec, value: it.id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: ImportSpec): File => it.file;
    return file(this);
  }

  locateForType(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(rowForType(this)), file);
  }

  /** `services.getTypeAtLocation(node)` */
  typeAtLocation(): Type {
    return this.locateForType(fileOf(this)).getTypeAtLocation();
  }

  /**
   * True if it's a node in the tree, as opposed to an element of a HIR vector that isn't reachable from the
   * file or that's synthesized from a JSDoc comment.
   */
  isInTree(): boolean {
    "use inline";
    return this.id < this.file.hir.importSpecs.length && !this.isSynthetic();
  }

  static new(file: File, id: ImportSpecId): ImportSpec {
    return new ImportSpec(file, id);
  }

  /** The node's source text. */
  text(): Bytes {
    return slice(this.file, this.span());
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq(other: ImportSpec): boolean {
    return this.id === other.id;
  }

  static fromRaw(file: File, id: u32): ImportSpec {
    return ImportSpec.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.importSpecs.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: ImportSpecId): ImportSpec | null {
    "use inline";
    return id < file.hir.importSpecs.length ? ImportSpec.new(file, id) : null;
  }

  raw(): HirImportSpec {
    return this.file.hir.importSpecs[this.id];
  }

  /** The name in the other module. It can be written as a string. */
  imported(): Ident {
    "use inline";
    return ident(this.file, this.raw().imported, this.raw().importedPos);
  }

  local(): Ident {
    "use inline";
    return ident(this.file, this.raw().local, this.raw().pos);
  }

  /** True if it has an `as`. */
  isRenamed(): boolean {
    "use inline";
    return this.raw().importedPos !== this.raw().pos;
  }

  /** `{ type a }` */
  isTypeOnly(): boolean {
    return this.raw().typeOnly;
  }

  import(): Import {
    return Import.new(this.file, this.raw().import_);
  }

  span(): LintSpanSpan {
    "use inline";
    return LintSpanSpan.new(this.raw().start, this.raw().end);
  }
}

/** A member of a class, an interface or a type literal. */
export class Member implements Value {
  constructor(
    readonly file: File,
    readonly id: MemberId,
  ) {}

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  index(): u32 {
    return this.id;
  }

  spannedSpan(): LintSpanSpan {
    return this.span();
  }

  packedNode(): Packed | null {
    return new Packed(Tag.Member, this.id);
  }

  row(): Row {
    "use inline";
    const row = (it: Member): Row => ({ kind: RowKind.Member, value: it.id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: Member): File => it.file;
    return file(this);
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  locateForType(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(rowForType(this)), file);
  }

  /** The `a` of `[[a]]: T`. */
  flowInternalSlot(): Ident | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const key = raw.key;
    if (key.kind === PropKeyKind.Name) {
      const name = key.value;
      if ((raw.flags & FLAGS_COMPUTED_NAME) !== 0) return ident(this.file, name, raw.namePos);
    }
    return null;
  }

  /** `services.getTypeAtLocation(node)` */
  typeAtLocation(): Type {
    return this.locateForType(fileOf(this)).getTypeAtLocation();
  }

  /** `services.esTreeNodeToTSNodeMap.get(node)` */
  tsNode(): TsNode {
    return this.locate(fileOf(this));
  }

  /** `...T`, or the `...` that ends an inexact object type. */
  isFlowSpread(): boolean {
    "use inline";
    const raw = this.tryRaw();
    return raw !== null && (raw.flags & FLAGS_REST) !== 0;
  }

  /**
   * True if it's a node in the tree, as opposed to an element of a HIR vector that isn't reachable from the
   * file or that's synthesized from a JSDoc comment.
   */
  isInTree(): boolean {
    const { id: i, file } = this;
    return (
      !(
        i >= file.bound.memberOwner.length ||
        (i < file.bound.memberOwner.length && file.bound.memberOwner[i].kind === MemberOwnerKind.None)
      ) && !this.isSynthetic()
    );
  }

  static new(file: File, id: MemberId): Member {
    return new Member(file, id);
  }

  /** The node's source text. */
  text(): Bytes {
    return slice(this.file, this.span());
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq(other: Member): boolean {
    return this.id === other.id;
  }

  hash2(state: Pinned<FxHasher>): void {
    u32Hash(this.id, state);
  }

  static fromRaw(file: File, id: u32): Member {
    return Member.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.members.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: MemberId): Member | null {
    "use inline";
    return id < file.hir.members.length ? Member.new(file, id) : null;
  }

  raw(): SemaHirMember {
    return this.file.hir.members[this.id];
  }

  /**
   * `static constructor() {}` is also a `Constructor`, but ESLint treats it as a method. See
   * `Member.isConstructor`.
   */
  kind(): MemberKind {
    return this.raw().kind;
  }

  /**
   * ESLint's `kind === "constructor"`: a `Constructor` that isn't `static`, or a class method named with the string
   * `"constructor"` that TypeScript's parser doesn't treat as the constructor, like `"constructor"<T>() {}` or
   * `*"constructor"() {}`.
   */
  isConstructor(): boolean {
    const raw = this.raw();
    if ((raw.flags & FLAGS_STATIC) !== 0) return false;
    const kind = raw.kind;
    if (kind === MemberKind.Constructor) return true;
    if (kind === MemberKind.Method) {
      return (
        (raw.flags & FLAGS_STRING_NAME) !== 0 &&
        (raw.flags & FLAGS_COMPUTED_NAME) === 0 &&
        !this.isSignature() &&
        this.key()?.is("constructor") === true
      );
    }
    return false;
  }

  tryRaw(): SemaHirMember | null {
    "use inline";
    const at = this.id;
    return at < this.file.hir.members.length ? this.file.hir.members[at] : null;
  }

  /** `null` for a constructor, a static block and a signature without a name. */
  key(): Key | null {
    const raw = this.raw();
    const kind = raw.kind;
    if (!(kind === MemberKind.Property || kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter))
      return null;
    const isString = (raw.flags & FLAGS_STRING_NAME) !== 0;
    const x = (raw.flags & FLAGS_COMPUTED_NAME) !== 0;
    const nameKind =
      x && isString
        ? NameKind.ComputedString
        : x
          ? NameKind.ComputedNumber
          : !x && isString
            ? NameKind.StringLiteral
            : !x && (raw.flags & FLAGS_LITERAL_NAME) !== 0
              ? NameKind.NumericLiteral
              : NameKind.Identifier;
    return Key.new(this.file, raw.key, nameKind, raw.namePos);
  }

  /** The `e` of a `KeyKind.Computed` key. */
  computedKey(): Expr | null {
    "use inline";
    const raw = this.raw();
    if (
      (raw.kind === MemberKind.Property ||
        raw.kind === MemberKind.Method ||
        raw.kind === MemberKind.Getter ||
        raw.kind === MemberKind.Setter) &&
      raw.key.kind === PropKeyKind.Computed
    ) {
      const e = raw.key.value;
      return Expr.new(this.file, e);
    }
    return null;
  }

  /**
   * `STATIC`, `READONLY`, `OPTIONAL`, `DEFINITE`, `ABSTRACT`, `OVERRIDE`, `ACCESSOR`,
   * `AMBIENT`, `PUBLIC`, `PROTECTED`, `PRIVATE`
   */
  flags(): Flags {
    "use inline";
    if (hasSyntheticNodes(this.file)) return sourceFlags(this.file, this.raw().flags, this.modifiers());
    return this.raw().flags;
  }

  isStatic(): boolean {
    return (this.flags() & FLAGS_STATIC) !== 0;
  }

  /** True if it's in an interface or a type literal rather than a class. */
  isSignature(): boolean {
    "use inline";
    const at = this.id;
    const memberOwner = at < this.file.bound.memberOwner.length ? this.file.bound.memberOwner[at] : null;
    if (memberOwner !== null && (memberOwner.kind === MemberOwnerKind.Interface || memberOwner.kind === MemberOwnerKind.TypeLiteral))
      return true;
    return false;
  }

  /** A constructor's `constructor` token, which is its `key` in ESLint. It can be written as a string. */
  constructorKeyword(): Ident | null {
    "use inline";
    const raw = this.raw();
    const { kind: x, key: x2 } = raw;
    if (x === MemberKind.Constructor && x2.kind === PropKeyKind.Name) {
      const name = x2.value;
      return ident(this.file, name, raw.namePos);
    }
    return null;
  }

  /** A property's type annotation. */
  ty(): TypeNode | null {
    if (fnIdIsSome(this.raw().func)) return null;
    return TypeNode.inSource(this.file, this.raw().ty);
  }

  /** A property's initializer. */
  init(): Expr | null {
    return Expr.some(this.file, this.raw().init);
  }

  /** The function, for anything but a property. */
  func(): Func | null {
    return Func.some(this.file, this.raw().func);
  }

  /** Keywords and decorators, in source order. */
  modifiers(): List<Modifier> {
    "use inline";
    return List.run<Modifier, ModifierId>(this.file, this.raw().modifiers);
  }

  /** Starts at its first token, which can be a decorator or a modifier. Includes its `;` or `,`. */
  span(): LintSpanSpan {
    "use inline";
    return LintSpanSpan.new(this.raw().start, this.raw().loc.end);
  }

  /** The `Class`, the `Stmt` of the interface, or the `TypeNode` of the type literal. */
  parent(): Node {
    const at = this.id;
    const memberOwner = at < this.file.bound.memberOwner.length ? this.file.bound.memberOwner[at] : null;
    if (memberOwner !== null && memberOwner.kind === MemberOwnerKind.Class) {
      const class_ = memberOwner.value;
      return { kind: NodeKind.Class, value: Class.new(this.file, class_) };
    }
    if (memberOwner !== null && memberOwner.kind === MemberOwnerKind.TypeLiteral) {
      const ty = memberOwner.value;
      return { kind: NodeKind.Type, value: TypeNode.new(this.file, ty) };
    }
    return nodeParentOfOtherNode({ kind: NodeKind.Member, value: this });
  }
}

/** A keyword before a declaration, or a decorator. */
export class Modifier implements Value {
  constructor(
    readonly file: File,
    readonly id: ModifierId,
  ) {}

  /** The keyword or sign in the source: `static`, `proto`, `+`, `opaque`. */
  tokenSpan(): LintSpanSpan {
    const raw = this.tryRaw();
    return flowTokenSpanAt(this.file, raw !== null ? raw.pos : 0);
  }

  spannedSpan(): LintSpanSpan {
    return this.span();
  }

  static new(file: File, id: ModifierId): Modifier {
    return new Modifier(file, id);
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  static fromRaw(file: File, id: u32): Modifier {
    return Modifier.new(file, id);
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: ModifierId): Modifier | null {
    "use inline";
    return id < file.hir.modifiers.length ? Modifier.new(file, id) : null;
  }

  tryRaw(): SemaHirModifier | null {
    "use inline";
    const at = this.id;
    return at < this.file.hir.modifiers.length ? this.file.hir.modifiers[at] : null;
  }

  raw(): SemaHirModifier {
    return this.file.hir.modifiers[this.id];
  }

  /** A keyword's flag. Empty for a decorator. */
  flag(): Flags {
    "use inline";
    return modifierKindFlag(this.raw().kind);
  }

  /** The `e` of `@e`. */
  decorator(): Expr | null {
    "use inline";
    const kind = this.raw().kind;
    if (kind.kind === ModifierKindTag.Decorator) {
      const e = kind.value;
      return Expr.new(this.file, e);
    }
    return null;
  }

  span(): LintSpanSpan {
    const start = this.raw().pos;
    const kind = this.raw().kind;
    if (kind.kind === ModifierKindTag.Decorator) {
      const e = kind.value;
      return LintSpanSpan.new(start, Expr.new(this.file, e).outerSpan().end);
    }
    const flag = kind.value;
    return LintSpanSpan.new(start, (start + (modifierText(flag).length >>> 0)) >>> 0);
  }
}

/** `pat: ty = default`, `...pat`, `pat?`, `private pat` */
export class Param implements Value {
  constructor(
    readonly file: File,
    readonly id: ParamId,
  ) {}

  spannedSpan(): LintSpanSpan {
    return this.span();
  }

  packedNode(): Packed | null {
    return new Packed(Tag.Param, this.id);
  }

  row(): Row {
    "use inline";
    const row = (it: Param): Row => ({ kind: RowKind.Param, value: it.id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: Param): File => it.file;
    return file(this);
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  locateForType(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(rowForType(this)), file);
  }

  /** In a component: the `a` of `a as b`, the `'a'` of `'a' as b` and of `'a': T`. */
  flowOuterName(): LintSpanSpan | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const at = raw.pat;
    let inner: u32;
    if (at < this.file.hir.pats.length) {
      const pat = this.file.hir.pats[at];
      inner = pat.pos;
    } else {
      const ty = this.ty();
      if (ty === null) return null;
      inner = ty.outerSpan().start;
    }
    return !this.isRest() && raw.pos < inner ? flowTokenSpanAt(this.file, raw.pos) : null;
  }

  /** `services.getTypeAtLocation(node)` */
  typeAtLocation(): Type {
    return this.locateForType(fileOf(this)).getTypeAtLocation();
  }

  /**
   * True if it's a node in the tree, as opposed to an element of a HIR vector that isn't reachable from the
   * file or that's synthesized from a JSDoc comment.
   */
  isInTree(): boolean {
    const { id: i, file } = this;
    return i < file.bound.paramFn.length && fnIdIsSome(file.bound.paramFn[i]) && !this.isSynthetic();
  }

  raw(): SemaHirParam {
    return this.file.hir.params[this.id];
  }

  pat(): Pat {
    return Pat.new(this.file, this.raw().pat);
  }

  ty(): TypeNode | null {
    return TypeNode.inSource(this.file, this.raw().ty);
  }

  default(): Expr | null {
    return Expr.some(this.file, this.raw().default_);
  }

  /** `REST`, `OPTIONAL`, `PARAMETER_PROPERTY`, and the modifiers. */
  flags(): Flags {
    return this.raw().flags;
  }

  isRest(): boolean {
    "use inline";
    return (this.flags() & FLAGS_REST) !== 0;
  }

  isOptional(): boolean {
    "use inline";
    return (this.flags() & FLAGS_OPTIONAL) !== 0 && (this.flags() & FLAGS_REPARSED) === 0;
  }

  /** `constructor(private x)`, which also declares a class property. */
  isParameterProperty(): boolean {
    "use inline";
    return (this.flags() & FLAGS_PARAMETER_PROPERTY) !== 0;
  }

  /** Keywords and decorators, in source order. */
  modifiers(): List<Modifier> {
    "use inline";
    const at = this.id;
    if (at < this.file.hir.modifiersOfParams.length) {
      const list = this.file.hir.modifiersOfParams[at];
      return List.run<Modifier, ModifierId>(this.file, list);
    }
    return List.empty(this.file);
  }

  /** Starts at its first token, which can be a decorator, a modifier or the `...`. */
  span(): LintSpanSpan {
    const raw = this.raw();
    let end: u32;
    if (raw.loc.end === 0) {
      const end2 = this.pat().span().end;
      const ty = this.ty();
      const x = ty !== null ? ty.span().end : null;
      const expr = this.default();
      const all: Lasting<(u32 | null)[]> = [end2, x, expr !== null ? expr.outerSpan().end : null];
      let best: u32 | null = null;
      let top: u32 | null = null;
      for (const item of all) {
        if (item === null) continue;
        if (top === null || orderOf(item, top) >= 0) {
          best = item;
          top = item;
        }
      }
      end = best ?? raw.pos;
    } else {
      const rawEnd = raw.loc.end;
      // The HIR's end is too early for a name written with an escape.
      end = Math.max(rawEnd, this.pat().span().end);
    }
    return LintSpanSpan.new(raw.pos, end);
  }

  /**
   * The pattern, the `?` and the type annotation. This is the range of ESLint's `Identifier`, `ObjectPattern` or
   * `ArrayPattern` for the parameter, because typescript-eslint includes the `?` and the annotation in that node.
   */
  bindingSpan(): LintSpanSpan {
    const pat = this.pat().span();
    const ty = this.ty();
    const end =
      ty !== null ? ty.outerSpan().end : ty === null && this.isOptional() ? (skipTrivia(this.file.hir.text, pat.end) + 1) >>> 0 : pat.end;
    return LintSpanSpan.new(pat.start, end);
  }

  /**
   * Excludes decorators and modifiers. This is the range of ESLint's node for the parameter, or of the `parameter`
   * of a `TSParameterProperty`: the `AssignmentPattern` of `a = 1`, the `RestElement` of `...a`, otherwise
   * `Param.bindingSpan`.
   */
  spanWithoutModifiers(): LintSpanSpan {
    const whole = this.span();
    const last = this.modifiers().last(Modifier);
    const start = last !== null ? skipTrivia(this.file.hir.text, last.span().end) : whole.start;
    return LintSpanSpan.new(start, whole.end);
  }

  func(): Func | null {
    "use inline";
    const at = this.id;
    if (at >= this.file.bound.paramFn.length) return null;
    return Func.some(this.file, this.file.bound.paramFn[at]);
  }

  static new(file: File, id: ParamId): Param {
    return new Param(file, id);
  }

  /** The node's source text. */
  text(): Bytes {
    "use inline";
    return slice(this.file, this.span());
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq(other: Param): boolean {
    return this.id === other.id;
  }

  static fromRaw(file: File, id: u32): Param {
    return Param.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.params.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: ParamId): Param | null {
    "use inline";
    return id < file.hir.params.length ? Param.new(file, id) : null;
  }

  tryRaw(): SemaHirParam | null {
    "use inline";
    const at = this.id;
    return at < this.file.hir.params.length ? this.file.hir.params[at] : null;
  }
}

/** A property of an object literal, or an attribute of a JSX element. */
export class Prop implements Value {
  constructor(
    readonly file: File,
    readonly id: PropId,
  ) {}

  spannedSpan(): LintSpanSpan {
    return this.span();
  }

  packedNode(): Packed | null {
    return new Packed(Tag.Prop, this.id);
  }

  row(): Row {
    "use inline";
    const row = (it: Prop): Row => ({ kind: RowKind.Prop, value: it.id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: Prop): File => it.file;
    return file(this);
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  locateForType(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(rowForType(this)), file);
  }

  /** `services.getTypeAtLocation(node)` */
  typeAtLocation(): Type {
    return this.locateForType(fileOf(this)).getTypeAtLocation();
  }

  /** `services.esTreeNodeToTSNodeMap.get(node)` */
  tsNode(): TsNode {
    return this.locate(fileOf(this));
  }

  /**
   * True if it's a node in the tree, as opposed to an element of a HIR vector that isn't reachable from the
   * file or that's synthesized from a JSDoc comment.
   */
  isInTree(): boolean {
    const { id: i, file } = this;
    return (
      i < file.bound.propOwner.length && exprIdIsSome(file.bound.propOwner[i]) && !isImportAttribute(file, this.id) && !this.isSynthetic()
    );
  }

  static new(file: File, id: PropId): Prop {
    return new Prop(file, id);
  }

  /** The node's source text. */
  text(): Bytes {
    "use inline";
    return slice(this.file, this.span());
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq(other: Prop): boolean {
    return this.id === other.id;
  }

  static fromRaw(file: File, id: u32): Prop {
    return Prop.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.props.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: PropId): Prop | null {
    "use inline";
    return id < file.hir.props.length ? Prop.new(file, id) : null;
  }

  raw(): SemaHirProp {
    return this.file.hir.props[this.id];
  }

  kind(): PropKind {
    return this.raw().kind;
  }

  /** `null` for a spread. */
  key(): Key | null {
    "use inline";
    const raw = this.raw();
    if (raw.kind === PropKind.Spread) return null;
    return Key.new(this.file, raw.key, raw.nameKind, raw.pos);
  }

  /** Same as `Key.isComputed` on its key. */
  hasComputedKey(): boolean {
    "use inline";
    const raw = this.raw();
    return raw.kind !== PropKind.Spread && isComputed(raw.key, raw.nameKind);
  }

  /** The `e` of a `KeyKind.Computed` key. */
  computedKey(): Expr | null {
    "use inline";
    const raw = this.raw();
    if (raw.kind === PropKind.Spread) return null;
    if (raw.key.kind === PropKeyKind.Computed) {
      const e = raw.key.value;
      return Expr.new(this.file, e);
    }
    return null;
  }

  /**
   * - `Init`: the value. `null` for a JSX attribute without one.
   * - `Shorthand`: the identifier. In a destructuring assignment `{ a = 1 }` it's an `Assign` of the default to the
   *   identifier.
   * - `Spread`: the spread expression.
   * - `Method`, `Getter`, `Setter`: an `ExprKind.Fn`.
   */
  value(): Expr | null {
    return Expr.some(this.file, this.raw().value);
  }

  /** A method's or accessor's function. */
  func(): Func | null {
    const kind = this.kind();
    if (kind === PropKind.Method || kind === PropKind.Getter || kind === PropKind.Setter) {
      const expr = this.value();
      if (expr === null) return null;
      return expr.asFn();
    }
    return null;
  }

  /** `a?() {}`, which is an error. */
  isOptional(): boolean {
    "use inline";
    const at = this.raw().postfixToken;
    return at !== 0 && at < this.file.hir.text.length && this.file.hir.text[at] === ch("?");
  }

  isJsxAttribute(): boolean {
    return this.raw().nameKind === NameKind.Jsx;
  }

  /**
   * True for a `key: "value"` entry of the `with { .. }` after a module specifier or in an import type (see
   * `ImportAttributes.entries`). The entry isn't a node in the tree, but its value is.
   */
  isImportAttribute(): boolean {
    return isImportAttribute(this.file, this.id);
  }

  /** Keywords and decorators, in source order. Everything but a method's `async` is an error. */
  modifiers(): List<Modifier> {
    const all = this.file.hir.modifiersOfProps;
    const at = searchBy(all, x => {
      return orderOf(x[0], this.id);
    });
    if (!(at instanceof ThrownUsize)) return List.run<Modifier, ModifierId>(this.file, all[at][1]);
    return List.empty(this.file);
  }

  /** Starts at its first token: `async`, `get`, `set`, `*`, `...`, or the name. */
  span(): LintSpanSpan {
    const raw = this.raw();
    let end: u32;
    if (raw.end === 0) {
      const expr = this.value();
      end = expr !== null ? expr.outerSpan().end : raw.pos;
    } else {
      const rawEnd = raw.end;
      end = rawEnd;
    }
    return LintSpanSpan.new(raw.start, end);
  }

  /**
   * The object literal or the JSX element. For an [import attribute](Prop::is_import_attribute),
   * the `Stmt` of the import or the export, or the `TypeNode` of the import type.
   */
  parent(): Node {
    const at = this.id;
    if (at < this.file.bound.propOwner.length) {
      const owner = this.file.bound.propOwner[at];
      if (exprIdIsSome(owner) && this.file.hir.importAttributes.length === 0) {
        return { kind: NodeKind.Expr, value: Expr.new(this.file, owner) };
      }
    }
    return nodeParentOfOtherNode({ kind: NodeKind.Prop, value: this });
  }
}

/** `const in out T extends C = D` */
export class TypeParam implements Value {
  constructor(
    readonly file: File,
    readonly id: TypeParamId,
  ) {}

  spannedSpan(): LintSpanSpan {
    return this.span();
  }

  packedNode(): Packed | null {
    return new Packed(Tag.TypeParam, this.id);
  }

  /** `const`, and the variance: `+`, `-`, `in`, `out`. */
  modifiers(): List<Modifier> {
    const raw = this.tryRaw();
    return List.run<Modifier, ModifierId>(this.file, raw !== null ? raw.modifiers : EMPTY_SPAN);
  }

  /** The token after the name: `:` or `extends` before a bound, `in` in a mapped type. */
  flowTokenAfterName(): Bytes {
    return slice(this.file, nextToken(this.file.hir.text, this.getName().span().end));
  }

  row(): Row {
    "use inline";
    const row = (it: TypeParam): Row => ({ kind: RowKind.TypeParam, value: it.id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: TypeParam): File => it.file;
    return file(this);
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  /** `services.esTreeNodeToTSNodeMap.get(node)` */
  tsNode(): TsNode {
    return this.locate(fileOf(this));
  }

  /**
   * True if it's a node in the tree, as opposed to an element of a HIR vector that isn't reachable from the
   * file or that's synthesized from a JSDoc comment.
   */
  isInTree(): boolean {
    const { id: i, file } = this;
    return i < file.bound.typeParamScope.length && scopeIdIsSome(file.bound.typeParamScope[i]) && !this.isSynthetic();
  }

  raw(): HirTypeParam {
    return this.file.hir.typeParams[this.id];
  }

  getName(): Ident {
    "use inline";
    return ident(this.file, this.raw().name, this.raw().pos);
  }

  constraint(): TypeNode | null {
    return TypeNode.some(this.file, this.raw().constraint);
  }

  default(): TypeNode | null {
    return TypeNode.some(this.file, this.raw().default_);
  }

  /** `CONST`, `IN`, `OUT` */
  flags(): Flags {
    return this.raw().flags;
  }

  span(): LintSpanSpan {
    "use inline";
    return LintSpanSpan.new(this.raw().start, this.raw().end);
  }

  /**
   * The node that declares it: a `Func`, a `Class`, the `Stmt` of an interface or a type alias, or the `TypeNode` of
   * an `infer` or a mapped type.
   */
  parent(): Node {
    "use inline";
    return nodeParent({ kind: NodeKind.TypeParam, value: this });
  }

  static new(file: File, id: TypeParamId): TypeParam {
    return new TypeParam(file, id);
  }

  /** The node's source text. */
  text(): Bytes {
    return slice(this.file, this.span());
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq(other: TypeParam): boolean {
    return this.id === other.id;
  }

  static fromRaw(file: File, id: u32): TypeParam {
    return TypeParam.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.typeParams.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: TypeParamId): TypeParam | null {
    "use inline";
    return id < file.hir.typeParams.length ? TypeParam.new(file, id) : null;
  }

  tryRaw(): HirTypeParam | null {
    "use inline";
    const at = this.id;
    return at < this.file.hir.typeParams.length ? this.file.hir.typeParams[at] : null;
  }

  symbol(): SemanticSymbol | null {
    "use inline";
    return SemanticSymbol.declaredBy(this.file, { kind: DeclKind.TypeParam, value: this.id });
  }
}

/** `type A<T> = ..` */
export class Alias implements Value {
  constructor(
    readonly file: File,
    readonly id: AliasId,
  ) {}

  static new(file: File, id: AliasId): Alias {
    return new Alias(file, id);
  }

  raw(): SemaHirAlias {
    return this.file.hir.aliases[this.id];
  }

  stmt(): Stmt {
    return Stmt.new(this.file, this.raw().stmt);
  }

  getName(): Ident {
    "use inline";
    return ident(this.file, this.raw().name, this.raw().namePos);
  }

  flags(): Flags {
    return this.raw().flags;
  }

  typeParams(): List<TypeParam> {
    "use inline";
    return List.run<TypeParam, TypeParamId>(this.file, this.raw().typeParams);
  }

  ty(): TypeNode {
    return TypeNode.new(this.file, this.raw().ty);
  }
}

/** `enum E { .. }`, `const enum E { .. }` */
export class Enum implements Value {
  constructor(
    readonly file: File,
    readonly id: EnumId,
  ) {}

  row(): Row {
    "use inline";
    const row = (it: Enum): Row => ({ kind: RowKind.Stmt, value: it.stmt().id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: Enum): File => it.stmt().file;
    return file(this);
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  /** `services.esTreeNodeToTSNodeMap.get(node)` */
  tsNode(): TsNode {
    return this.locate(fileOf(this));
  }

  /** The `string` of `enum A of string {}`. */
  flowExplicitType(): LintSpanSpan | null {
    const file = this.stmt().file;
    const of = nextToken(file.hir.text, this.getName().span().end);
    return isText(slice(file, of), "of") ? nextToken(file.hir.text, of.end) : null;
  }

  static new(file: File, id: EnumId): Enum {
    return new Enum(file, id);
  }

  raw(): SemaHirEnum {
    return this.file.hir.enums[this.id];
  }

  stmt(): Stmt {
    return Stmt.new(this.file, this.raw().stmt);
  }

  span(): LintSpanSpan {
    return this.stmt().span();
  }

  getName(): Ident {
    "use inline";
    return ident(this.file, this.raw().name, this.raw().namePos);
  }

  /** `CONST`, `AMBIENT`, `EXPORT` */
  flags(): Flags {
    return this.raw().flags;
  }

  members(): List<EnumMember> {
    "use inline";
    return List.run<EnumMember, EnumMemberId>(this.file, this.raw().members);
  }

  /** The `{ .. }` around the members. */
  bodySpan(): LintSpanSpan {
    return LintSpanSpan.new(skipTrivia(this.file.hir.text, this.getName().span().end), this.span().end);
  }
}

/** `export { a as b }`, `export { a as b } from "spec"` */
export class Export implements Value {
  constructor(
    readonly file: File,
    readonly id: ExportId,
  ) {}

  eq(other: Export): boolean {
    return this.id === other.id;
  }

  static new(file: File, id: ExportId): Export {
    return new Export(file, id);
  }

  raw(): SemaHirExport {
    return this.file.hir.exports[this.id];
  }

  stmt(): Stmt {
    return Stmt.new(this.file, this.raw().stmt);
  }

  /** The module specifier after `from`. */
  spec(): Name | null {
    return nameIfSome(this.file, this.raw().spec);
  }

  hasFrom(): boolean {
    return this.raw().hasModuleSpecifier;
  }

  items(): List<ExportSpec> {
    "use inline";
    return List.run<ExportSpec, ExportSpecId>(this.file, this.raw().items);
  }

  /** `export type { .. }` */
  isTypeOnly(): boolean {
    return this.raw().typeOnly;
  }

  /** The module specifier with its quotes. */
  specSpan(): LintSpanSpan | null {
    return this.stmt().moduleSpecifierSpan();
  }

  /** `with { type: "json" }` */
  attributes(): ImportAttributes | null {
    return this.stmt().importAttributes();
  }
}

/**
 * `import default, * as namespace from "spec"`, `import default, { named } from "spec"`,
 * `import "spec"`
 */
export class Import implements Value {
  constructor(
    readonly file: File,
    readonly id: ImportId,
  ) {}

  eq(other: Import): boolean {
    return this.id === other.id;
  }

  static new(file: File, id: ImportId): Import {
    return new Import(file, id);
  }

  raw(): SemaHirImport {
    return this.file.hir.imports[this.id];
  }

  stmt(): Stmt {
    return Stmt.new(this.file, this.raw().stmt);
  }

  span(): LintSpanSpan {
    return this.stmt().span();
  }

  /** The module specifier. */
  spec(): Name {
    return astName(this.file, this.raw().spec);
  }

  default(): Ident | null {
    "use inline";
    return identIfSome(this.file, this.raw().default_, this.raw().defaultPos);
  }

  namespace(): Ident | null {
    "use inline";
    return identIfSome(this.file, this.raw().namespace, this.raw().namespacePos);
  }

  /** `* as namespace` */
  namespaceSpan(): LintSpanSpan | null {
    const name = this.namespace();
    if (name === null) return null;
    return LintSpanSpan.new(this.raw().namespaceStart, name.span().end);
  }

  named(): List<ImportSpec> {
    "use inline";
    return List.run<ImportSpec, ImportSpecId>(this.file, this.raw().named);
  }

  /** True if it has `{ }`, even if they're empty. */
  hasNamedImports(): boolean {
    return this.raw().hasNamedImports;
  }

  /** `import type ..` */
  isTypeOnly(): boolean {
    return this.raw().typeOnly;
  }

  /** `import defer ..` */
  isDeferred(): boolean {
    return this.phase() === "defer";
  }

  /** `"defer"` for `import defer ..`, `"source"` for `import source ..`. */
  phase(): string | null {
    "use inline";
    const raw = this.raw();
    return raw.isDeferred ? phaseAt(this.file, raw.clauseStart) : null;
  }

  /** `import "spec"` */
  isSideEffect(): boolean {
    "use inline";
    const raw = this.raw();
    return atomIsNone(raw.default_) && atomIsNone(raw.namespace) && !raw.hasNamedImports;
  }

  /** The module specifier with its quotes. */
  specSpan(): LintSpanSpan | null {
    return this.stmt().moduleSpecifierSpan();
  }

  /** `with { type: "json" }` */
  attributes(): ImportAttributes | null {
    return this.stmt().importAttributes();
  }

  /** Everything between `import` and `from`. */
  clauseSpan(): LintSpanSpan {
    "use inline";
    return LintSpanSpan.new(this.raw().clauseStart, this.raw().clauseEnd);
  }
}

/** `import name = require("spec")`, `import name = A.B.C` */
export class ImportEquals implements Value {
  constructor(
    readonly file: File,
    readonly id: ImportEqualsId,
  ) {}

  row(): Row {
    "use inline";
    const row = (it: ImportEquals): Row => ({ kind: RowKind.Stmt, value: it.stmt().id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: ImportEquals): File => it.stmt().file;
    return file(this);
  }

  locateForType(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(rowForType(this)), file);
  }

  /** `services.getTypeAtLocation(node)` */
  typeAtLocation(): Type {
    return this.locateForType(fileOf(this)).getTypeAtLocation();
  }

  static new(file: File, id: ImportEqualsId): ImportEquals {
    return new ImportEquals(file, id);
  }

  raw(): HirImportEquals {
    return this.file.hir.importEquals[this.id];
  }

  stmt(): Stmt {
    return Stmt.new(this.file, this.raw().stmt);
  }

  getName(): Ident {
    "use inline";
    return ident(this.file, this.raw().name, this.raw().namePos);
  }

  target(): ImportEqualsTarget {
    const target2 = this.raw().target;
    if (target2.kind === HirImportEqualsTargetKind.Require) {
      const spec = target2.value;
      return { kind: ImportEqualsTargetKind.Require, value: nameIfSome(this.file, spec) };
    }
    const names = target2.value;
    return { kind: ImportEqualsTargetKind.Entity, value: EntityName.new(this.file, names) };
  }

  /** `EXPORT`, `TYPE_ONLY` */
  flags(): Flags {
    return this.raw().flags;
  }

  /** `require("spec")`, the range of ESLint's `TSExternalModuleReference`. */
  requireSpan(): LintSpanSpan | null {
    const spec = this.stmt().moduleSpecifierSpan();
    if (spec === null) return null;
    const text = this.file.hir.text;
    const open = Math.max(endOfTokenBefore(this.file, spec.start) - 1, 0);
    const keywordEnd = endOfTokenBefore(this.file, open);
    return LintSpanSpan.new(Math.max(keywordEnd - ("require".length >>> 0), 0), (skipTrivia(text, spec.end) + 1) >>> 0);
  }
}

/** `interface I<T> extends A, B { .. }` */
export class Interface implements Value {
  constructor(
    readonly file: File,
    readonly id: InterfaceId,
  ) {}

  /** The `C` of `opaque type A: B = C`. The bounds are in `Interface.extends`. */
  flowOpaqueType(): TypeNode | null {
    const file = this.stmt().file;
    const at = this.id;
    if (at >= file.hir.interfaces.length) return null;
    return List.ids<TypeNode, TypeNodeId>(file, file.hir.interfaces[at].otherHeritage).first(TypeNode);
  }

  eq(other: Interface): boolean {
    return this.id === other.id;
  }

  static new(file: File, id: InterfaceId): Interface {
    return new Interface(file, id);
  }

  raw(): HirInterface {
    return this.file.hir.interfaces[this.id];
  }

  stmt(): Stmt {
    return Stmt.new(this.file, this.raw().stmt);
  }

  span(): LintSpanSpan {
    return this.stmt().span();
  }

  getName(): Ident {
    "use inline";
    return ident(this.file, this.raw().name, this.raw().namePos);
  }

  flags(): Flags {
    return this.raw().flags;
  }

  typeParams(): List<TypeParam> {
    "use inline";
    return List.run<TypeParam, TypeParamId>(this.file, this.raw().typeParams);
  }

  extends(): List<TypeNode> {
    "use inline";
    return List.ids<TypeNode, TypeNodeId>(this.file, this.raw().extends_);
  }

  members(): List<Member> {
    "use inline";
    return List.run<Member, MemberId>(this.file, this.raw().members);
  }

  /** The `{ .. }` around the members. */
  bodySpan(): LintSpanSpan {
    const extends2 = this.extends().last(TypeNode);
    const x = extends2 !== null ? extends2.span().end : null;
    let x2: u32 | null;
    if (x !== null) {
      x2 = x;
    } else {
      const angleBracketsSpan2 = this.typeParams().angleBracketsSpan2();
      x2 = angleBracketsSpan2 !== null ? angleBracketsSpan2.end : null;
    }
    const headEnd = x2 ?? this.getName().span().end;
    return LintSpanSpan.new(skipTrivia(this.file.hir.text, headEnd), this.span().end);
  }
}

/**
 * `namespace N { .. }`, `module N { .. }`, `declare module "m" { .. }`, `declare global { .. }`
 *
 * `namespace A.B { .. }` is stored as a namespace `A` whose only statement is `B { .. }` (see `Module.nested`).
 * That statement isn't a node, because ESLint has a single `TSModuleDeclaration` whose `id` is a
 * `TSQualifiedName`. So no listener is called with it, the statements between the braces have `A` as their parent,
 * and `Module.body` returns them for both `A` and `B`.
 */
export class Module implements Value {
  constructor(
    readonly file: File,
    readonly id: ModuleId,
  ) {}

  row(): Row {
    "use inline";
    const row = (it: Module): Row => ({ kind: RowKind.Stmt, value: it.stmt().id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: Module): File => it.stmt().file;
    return file(this);
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  /** `services.esTreeNodeToTSNodeMap.get(node)` */
  tsNode(): TsNode {
    return this.locate(fileOf(this));
  }

  eq(other: Module): boolean {
    return this.id === other.id;
  }

  static new(file: File, id: ModuleId): Module {
    return new Module(file, id);
  }

  raw(): SemaHirModule {
    return this.file.hir.modules[this.id];
  }

  stmt(): Stmt {
    return Stmt.new(this.file, this.raw().stmt);
  }

  span(): LintSpanSpan {
    return this.stmt().span();
  }

  getName(): ModuleName {
    const pos = this.raw().namePos;
    const name2 = this.raw().name;
    switch (name2.kind) {
      case HirModuleNameKind.Ident: {
        const name = name2.value;
        return { kind: ModuleNameKind.Ident, value: ident(this.file, name, pos) };
      }
      case HirModuleNameKind.String: {
        const name = name2.value;
        return { kind: ModuleNameKind.String, value: ident(this.file, name, pos) };
      }
      case HirModuleNameKind.Global:
        return { kind: ModuleNameKind.Global };
    }
  }

  /** The statements between the braces. It's the same list for the `A`, `B` and `C` of `namespace A.B.C { .. }`. */
  body(): List<Stmt> {
    "use inline";
    return this.innermost().storedBody();
  }

  /** For the `A` of `namespace A.B { .. }`, this is `B { .. }`. */
  storedBody(): List<Stmt> {
    "use inline";
    return List.ids<Stmt, StmtId>(this.file, this.raw().body);
  }

  /** False for `declare module "m";`. */
  hasBody(): boolean {
    return this.raw().hasBody;
  }

  /** True if it's written with the `module` keyword instead of `namespace`. */
  usesModuleKeyword(): boolean {
    return this.raw().specifiesModule;
  }

  /** The span of the name. For `declare global`, the `global` keyword. */
  nameSpan(): LintSpanSpan {
    const name = this.getName();
    if (name.kind === ModuleNameKind.Ident || name.kind === ModuleNameKind.String) return name.value.span();
    const start = this.raw().namePos;
    return LintSpanSpan.new(start, (start + ("global".length >>> 0)) >>> 0);
  }

  /** The `{ .. }`. It's the same span for the `A`, `B` and `C` of `namespace A.B.C { .. }`. */
  bodySpan(): LintSpanSpan | null {
    const last = this.innermost();
    return last.hasBody() ? LintSpanSpan.new(skipTrivia(this.file.hir.text, last.nameSpan().end), last.span().end) : null;
  }

  /** The `C` of `namespace A.B.C { .. }`. Returns itself if its name has no dots. */
  innermost(): Module {
    "use inline";
    let at: Module = this;
    for (let nested: Module | null = at.nested(); nested !== null; nested = at.nested()) at = nested;
    return at;
  }

  /** The `A` of `namespace A.B.C { .. }`, which is the node. Returns itself if it's already the outermost. */
  outermost(): Module {
    const nestedNamespace = isNestedNamespace(this.file, this.raw().stmt);
    let outer: Module | null;
    if (nestedNamespace) {
      const stmt = nodeAsStmt(this.stmt().parent());
      outer = stmt !== null ? stmt.asModule() : null;
    } else {
      outer = null;
    }
    return outer ?? this;
  }

  /** The `B` of `namespace A.B`. */
  nested(): Module | null {
    const stored = this.storedBody();
    const only = stored.first(Stmt);
    if (!(only !== null && stored.getLen(Stmt) === 1)) return null;
    const nested = only.asModule();
    if (nested !== null && isNestedNamespace(this.file, only.id)) return nested;
    return null;
  }
}

export const enum ModuleNameKind {
  /** `namespace N` */
  Ident,
  /** `declare module "m"` */
  String,
  /** `declare global` */
  Global,
}
export type ModuleName =
  | { readonly kind: ModuleNameKind.Ident; readonly value: Ident }
  | { readonly kind: ModuleNameKind.String; readonly value: Ident }
  | { readonly kind: ModuleNameKind.Global };

export const enum ImportEqualsTargetKind {
  Require,
  Entity,
}
export type ImportEqualsTarget =
  | { readonly kind: ImportEqualsTargetKind.Require; readonly value: Name | null }
  | { readonly kind: ImportEqualsTargetKind.Entity; readonly value: EntityName };

export class ThrownDeclFunc implements Value {
  constructor(readonly error: Func) {}
}

export class OfDeclClass {
  static hashOne(self: Class): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(declClass: Class, other: Class): boolean {
    "use inline";
    return declClass.eq2(other);
  }
}

export class OfDeclMember {
  static hashOne(self: Member): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(declMember: Member, other: Member): boolean {
    "use inline";
    return declMember.eq(other);
  }
}
