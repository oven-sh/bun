"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isAsciiHexDigit, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, reversePart, searchBy, vecOf } from "../../../rust/vec.ts";
import { ch, floatOf, letters, subarray, u64, wrapU64 } from "dough";
import { ReferenceSiteKind, equalsReferenceSite } from "../../ahead.ts";
import { contains, immutableLastIndexOfChar, indexOfAny, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import { u32Hash } from "../../common/answers.ts";
import { Class, Func, Member, Prop } from "./decl.ts";
import { unescape } from "./entities.ts";
import {
  type Iter,
  List,
  enclosingJsdocCast,
  endOfIdentifier,
  hasNoUnicodeEscapeIn,
  hasSyntheticNodes,
  ident,
  isInJsdoc,
  isInJsxTagWithDots,
  isParenthesized,
  manglesPrivateNames,
  name as astName,
  nameIfSome,
  privateName,
  slice,
  typesFollowJsdocCasts,
  unwrapJsdocCasts,
  withJsdocCasts,
} from "./index.ts";
import type { Ident, Name } from "./name.ts";
import { Packed, Tag, isClearlyNotWrapper, nodeFromBinderParent, parents } from "./node.ts";
import { Stmt as StmtStmt, VarDecl } from "./stmt.ts";
import { TypeNode } from "./ty.ts";
import { type Node, NodeKind } from "./walk.ts";
import { Parser } from "../language.ts";
import type { File } from "../runner.ts";
import { Reference, SemanticSymbol, referenceList } from "../semantic/index.ts";
import { Span } from "../span.ts";
import { nextToken, skipTrivia, tokenLen } from "../tokens/index.ts";
import { fileOf, locationLocate, rowForType } from "../types/locate.ts";
import type { TsNode } from "../types/node.ts";
import type { Signature } from "../types/signature.ts";
import type { TsSymbol } from "../types/symbol.ts";
import type { Type } from "../types/ty.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import { ParentKind } from "../../sema/bind/index.ts";
import { Location, type Row, RowKind } from "../../sema/check/services/vocabulary.ts";
import {
  BinOp,
  type Call as SemaHirCall,
  type CallId,
  Chain,
  EMPTY_ID_LIST,
  EXPR_ID_NONE,
  type Expr as SemaHirExpr,
  type ExprId,
  ExprKindTag as HirExprKindTag,
  ExprTag,
  INCOMPLETE_TEMPLATE,
  type IdList,
  type Jsx as SemaHirJsx,
  type JsxId,
  NameKind,
  type PropId,
  PropKind,
  StmtKindTag,
  type TypeNodeId,
  UnOp,
  exprIdCmp,
  exprKindTag,
  templateIn,
} from "../../sema/hir.ts";

export function getIndexOfExprKind(exprKind: ExprKind): Expr {
  switch (exprKind.kind) {
    case ExprKindTag.Index:
      return exprKind.index;
    default:
      unreachable();
  }
}

export function getNameOfExprKind(exprKind: ExprKind): Ident {
  switch (exprKind.kind) {
    case ExprKindTag.Dot:
      return exprKind.name;
    default:
      unreachable();
  }
}

export function getObjOfExprKind(exprKind: ExprKind): Expr {
  switch (exprKind.kind) {
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
      return exprKind.obj;
    default:
      unreachable();
  }
}

export function getOpOfExprKind(exprKind: ExprKind): UnOp {
  switch (exprKind.kind) {
    case ExprKindTag.Unary:
      return exprKind.op;
    default:
      unreachable();
  }
}

export function getOpOfExprKind_2(exprKind: ExprKind): u8 {
  switch (exprKind.kind) {
    case ExprKindTag.Assign:
      return exprKind.op;
    default:
      unreachable();
  }
}

export function getOpOfExprKind_3(exprKind: ExprKind): BinOp {
  switch (exprKind.kind) {
    case ExprKindTag.Binary:
      return exprKind.op;
    default:
      unreachable();
  }
}

export function getOperandOfExprKind(exprKind: ExprKind): Expr {
  switch (exprKind.kind) {
    case ExprKindTag.Unary:
      return exprKind.operand;
    default:
      unreachable();
  }
}

export function getTargetOfExprKind(exprKind: ExprKind): Expr {
  switch (exprKind.kind) {
    case ExprKindTag.Assign:
      return exprKind.target;
    default:
      unreachable();
  }
}

export function getTestOfExprKind(exprKind: ExprKind): Expr {
  switch (exprKind.kind) {
    case ExprKindTag.Cond:
      return exprKind.test;
    default:
      unreachable();
  }
}

export function getValueOfExprKind(exprKind: ExprKind): Template {
  switch (exprKind.kind) {
    case ExprKindTag.Template:
      return exprKind.value;
    default:
      unreachable();
  }
}

export function getValueOfExprKind_2(exprKind: ExprKind): Name {
  switch (exprKind.kind) {
    case ExprKindTag.Ident:
    case ExprKindTag.PrivateIdentifier:
    case ExprKindTag.String:
    case ExprKindTag.BigInt:
      return exprKind.value;
    default:
      unreachable();
  }
}

export function getValueOfExprKind_3(exprKind: ExprKind): Func {
  switch (exprKind.kind) {
    case ExprKindTag.Fn:
      return exprKind.value;
    default:
      unreachable();
  }
}

export function getValueOfExprKind_4(exprKind: ExprKind): number {
  switch (exprKind.kind) {
    case ExprKindTag.Number:
      return exprKind.value;
    default:
      unreachable();
  }
}

export function getValueOfExprKind_5(exprKind: ExprKind): List<Prop> {
  switch (exprKind.kind) {
    case ExprKindTag.Object:
      return exprKind.value;
    default:
      unreachable();
  }
}

export function getValueOfExprKind_6(exprKind: ExprKind): List<Expr> {
  switch (exprKind.kind) {
    case ExprKindTag.Array:
      return exprKind.value;
    default:
      unreachable();
  }
}

export function getValueOfExprKind_7(exprKind: ExprKind): Expr {
  switch (exprKind.kind) {
    case ExprKindTag.Regex:
    case ExprKindTag.Assign:
    case ExprKindTag.Spread:
    case ExprKindTag.Await:
    case ExprKindTag.AsConst:
    case ExprKindTag.NonNull:
      return exprKind.value;
    default:
      unreachable();
  }
}

export function getValueOfExprKind_8(exprKind: ExprKind): Jsx {
  switch (exprKind.kind) {
    case ExprKindTag.Jsx:
      return exprKind.value;
    default:
      unreachable();
  }
}

export const enum ExprKindTag {
  /** A hole in an array literal, the empty `{}` of JSX, or the missing argument of `import()`. */
  Missing,
  Ident,
  /** The `#x` of `#x in a`. The name includes the `#`. */
  PrivateIdentifier,
  This,
  Super,
  Null,
  True,
  False,
  Number,
  /**
   * The value of `"a"` or `'a'`. In JSX it's also an attribute value (with `&amp;` and the like decoded, and `\` not
   * an escape), the text between elements (`Expr.isJsxText`), and a tag name such as `a-b` or `a:b`.
   */
  String,
  BigInt,
  Regex,
  Template,
  /** The tag is the callee and the substitutions are the arguments. */
  TaggedTemplate,
  /** A hole is `Missing`. */
  Array,
  Object,
  /** A function expression or an arrow function. Also the value of an object literal's method or accessor. */
  Fn,
  Class,
  /** `obj.name`, `obj?.name`, `obj.#name` */
  Dot,
  /** `obj[index]`, `obj?.[index]` */
  Index,
  Call,
  New,
  /** Includes `++` and `--`, `typeof`, `void` and `delete`. */
  Unary,
  /** Includes `&&`, `||`, `??`, `in`, `instanceof` and the comma operator. */
  Binary,
  /** `op` is `null` for plain `=`. A destructuring target is an `Array` or an `Object`. */
  Assign,
  Cond,
  Spread,
  Await,
  Yield,
  /** `expr as ty` or `<ty>expr`. `Expr.isAngleBracketAssertion` distinguishes them. */
  As,
  Satisfies,
  /** `expr as const`, `<const>expr` */
  AsConst,
  /**
   * `expr!`. `expr!!` and so on is also a single expression, ending at the last `!` (see
   * `Expr.inner_non_null_spans`). `(expr!)!` is two.
   */
  NonNull,
  /** `f<T>` without a call. */
  Instantiation,
  Jsx,
  /** `import(specifier, options)` */
  ImportCall,
  ImportMeta,
  NewTarget,
}
export type ExprKind =
  | { readonly kind: ExprKindTag.Missing }
  | { readonly kind: ExprKindTag.Ident; readonly value: Name }
  | { readonly kind: ExprKindTag.PrivateIdentifier; readonly value: Name }
  | { readonly kind: ExprKindTag.This }
  | { readonly kind: ExprKindTag.Super }
  | { readonly kind: ExprKindTag.Null }
  | { readonly kind: ExprKindTag.True }
  | { readonly kind: ExprKindTag.False }
  | { readonly kind: ExprKindTag.Number; readonly value: number }
  | { readonly kind: ExprKindTag.String; readonly value: Name }
  | { readonly kind: ExprKindTag.BigInt; readonly value: Name }
  | { readonly kind: ExprKindTag.Regex; readonly value: Expr }
  | { readonly kind: ExprKindTag.Template; readonly value: Template }
  | { readonly kind: ExprKindTag.TaggedTemplate; readonly value: Call }
  | { readonly kind: ExprKindTag.Array; readonly value: List<Expr> }
  | { readonly kind: ExprKindTag.Object; readonly value: List<Prop> }
  | { readonly kind: ExprKindTag.Fn; readonly value: Func }
  | { readonly kind: ExprKindTag.Class; readonly value: Class }
  | { readonly kind: ExprKindTag.Dot; readonly obj: Expr; readonly name: Ident; readonly chain: Chain }
  | { readonly kind: ExprKindTag.Index; readonly obj: Expr; readonly index: Expr; readonly chain: Chain }
  | { readonly kind: ExprKindTag.Call; readonly value: Call }
  | { readonly kind: ExprKindTag.New; readonly value: Call }
  | { readonly kind: ExprKindTag.Unary; readonly op: UnOp; readonly operand: Expr }
  | { readonly kind: ExprKindTag.Binary; readonly op: BinOp; readonly left: Expr; readonly right: Expr }
  | { readonly kind: ExprKindTag.Assign; readonly op: u8; readonly target: Expr; readonly value: Expr }
  | { readonly kind: ExprKindTag.Cond; readonly test: Expr; readonly yes: Expr; readonly no: Expr }
  | { readonly kind: ExprKindTag.Spread; readonly value: Expr }
  | { readonly kind: ExprKindTag.Await; readonly value: Expr }
  | { readonly kind: ExprKindTag.Yield; readonly value: Expr | null; readonly star: boolean }
  | { readonly kind: ExprKindTag.As; readonly expr: Expr; readonly ty: TypeNode }
  | { readonly kind: ExprKindTag.Satisfies; readonly expr: Expr; readonly ty: TypeNode }
  | { readonly kind: ExprKindTag.AsConst; readonly value: Expr }
  | { readonly kind: ExprKindTag.NonNull; readonly value: Expr }
  | { readonly kind: ExprKindTag.Instantiation; readonly expr: Expr; readonly typeArgs: List<TypeNode> }
  | { readonly kind: ExprKindTag.Jsx; readonly value: Jsx }
  | { readonly kind: ExprKindTag.ImportCall; readonly args: List<Expr> }
  | { readonly kind: ExprKindTag.ImportMeta }
  | { readonly kind: ExprKindTag.NewTarget };

function spanKind(tag: ExprTag): u64 {
  return wrapU64(1n << u64(tag));
}

function isNameOrLiteralKind(tag: ExprTag): u64 {
  return wrapU64(1n << u64(tag));
}

const KINDS: u64 = 0x3000000fffn;

/** An expression, excluding any parentheses around it. */
export class Expr implements Value {
  constructor(
    readonly file: File,
    readonly id: ExprId,
  ) {}

  eq(other: Expr): boolean {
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

  indexedIndex(): u32 {
    return this.id;
  }

  /** `(e: T)` */
  isFlowTypeCast(): boolean {
    return this.file.isFlow && this.isAngleBracketAssertion();
  }

  /** True if a `<` follows. `R<> { }` has a type argument list, but it's empty. */
  isBeforeFlowTypeArguments(): boolean {
    return isText(slice(this.file, nextToken(this.file.hir.text, this.outerSpan().end)), "<");
  }

  spannedSpan(): Span {
    return this.span();
  }

  packedNode(): Packed | null {
    "use inline";
    return new Packed(Tag.Expr, this.id);
  }

  row(): Row {
    "use inline";
    const row = (it: Expr): Row => ({ kind: RowKind.Expr, value: it.id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: Expr): File => it.file;
    return file(this);
  }

  /**
   * If you only care about one or two kinds, prefer `Expr.tag` or `asCall()`, `asBinary()` and so on. Those
   * inline to a few loads, while this is a real call.
   */
  kind(): ExprKind {
    "use noinline";
    const at = this.id;
    if (at < this.file.plainExprs.length) {
      const raw = this.file.plainExprs[at];
      return this.kindOf(raw, true);
    }
    return this.kindSlow();
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  locateForType(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(rowForType(this)), file);
  }

  kindSlow(): ExprKind {
    "use noinline";
    const raw = this.tryRaw();
    if (raw !== null) return this.kindOf(raw, false);
    return { kind: ExprKindTag.Missing };
  }

  /**
   * `PLAIN` means it's one of `File.plainExprs`. The rare cases live in separate `#[inline(never)]` functions to
   * keep the common path free of calls.
   */
  kindOf<PLAIN_ extends Exact<boolean>>(raw: SemaHirExpr, plain: PLAIN_): ExprKind {
    "use inline";
    const file = this.file;
    const kind = raw.kind;
    switch (kind.kind) {
      case HirExprKindTag.Missing:
        return { kind: ExprKindTag.Missing };
      case HirExprKindTag.Ident: {
        const name = kind.value;
        return { kind: ExprKindTag.Ident, value: astName(file, name) };
      }
      case HirExprKindTag.PrivateIdentifier: {
        const name = kind.value;
        return this.kindOfPrivateIdentifier(name);
      }
      case HirExprKindTag.This:
        return { kind: ExprKindTag.This };
      case HirExprKindTag.Super:
        return { kind: ExprKindTag.Super };
      case HirExprKindTag.Null:
        return { kind: ExprKindTag.Null };
      case HirExprKindTag.True:
        return { kind: ExprKindTag.True };
      case HirExprKindTag.False:
        return { kind: ExprKindTag.False };
      case HirExprKindTag.Number:
        return { kind: ExprKindTag.Number, value: fileNumber(file, kind.value) };
      case HirExprKindTag.String: {
        const text = kind.value;
        const at = raw.pos;
        if (at < file.hir.text.length && (file.hir.text[at] === ch('"') || file.hir.text[at] === ch("'")) && file.hir.jsx.length === 0) {
          return { kind: ExprKindTag.String, value: astName(file, text) };
        }
        return this.kindOfString(raw, text);
      }
      case HirExprKindTag.JsxText: {
        const text = kind.value;
        return { kind: ExprKindTag.String, value: astName(file, text) };
      }
      case HirExprKindTag.BigInt: {
        const text = kind.value;
        return { kind: ExprKindTag.BigInt, value: astName(file, text) };
      }
      case HirExprKindTag.Regex:
        return { kind: ExprKindTag.Regex, value: this };
      case HirExprKindTag.Template:
        return { kind: ExprKindTag.Template, value: new Template(this, kind.exprs, null) };
      case HirExprKindTag.TaggedTemplate: {
        const call = kind.value;
        return { kind: ExprKindTag.TaggedTemplate, value: Call.new(file, call) };
      }
      case HirExprKindTag.Array: {
        const elements = kind.value;
        return { kind: ExprKindTag.Array, value: List.ids<Expr, ExprId>(file, elements) };
      }
      case HirExprKindTag.Object: {
        const props = kind.value;
        return { kind: ExprKindTag.Object, value: List.run<Prop, PropId>(file, props) };
      }
      case HirExprKindTag.Fn:
        return { kind: ExprKindTag.Fn, value: Func.new(file, kind.value) };
      case HirExprKindTag.Class:
        return { kind: ExprKindTag.Class, value: Class.new(file, kind.value) };
      case HirExprKindTag.Dot: {
        const { obj, name, chain } = kind;
        return {
          kind: ExprKindTag.Dot,
          obj: plain ? new Expr(file, obj) : Expr.new(file, obj),
          name: memberName(file, name, file.hir.namePos(this.id)),
          chain,
        };
      }
      case HirExprKindTag.Index: {
        const { obj, index, chain } = kind;
        return {
          kind: ExprKindTag.Index,
          obj: plain ? new Expr(file, obj) : Expr.new(file, obj),
          index: plain ? new Expr(file, index) : Expr.new(file, index),
          chain,
        };
      }
      case HirExprKindTag.Call: {
        const call = kind.value;
        return { kind: ExprKindTag.Call, value: Call.new(file, call) };
      }
      case HirExprKindTag.New: {
        const call = kind.value;
        return { kind: ExprKindTag.New, value: Call.new(file, call) };
      }
      case HirExprKindTag.Unary: {
        const op = kind.op;
        const operand = kind.operand;
        return { kind: ExprKindTag.Unary, op, operand: plain ? new Expr(file, operand) : Expr.new(file, operand) };
      }
      case HirExprKindTag.Binary: {
        const op = kind.op;
        const { left, right } = kind;
        return {
          kind: ExprKindTag.Binary,
          op,
          left: plain ? new Expr(file, left) : Expr.new(file, left),
          right: plain ? new Expr(file, right) : Expr.new(file, right),
        };
      }
      case HirExprKindTag.Assign: {
        const op = kind.op !== 255 ? (kind.op as BinOp) : null;
        const { target, value } = kind;
        const x = plain ? new Expr(file, target) : Expr.new(file, target);
        return { kind: ExprKindTag.Assign, op: op ?? 255, target: x, value: plain ? new Expr(file, value) : Expr.new(file, value) };
      }
      case HirExprKindTag.Cond: {
        const { test, branches } = kind;
        const fileBranches = file.hir.branches(branches);
        const { yes, no } = fileBranches;
        const x = plain ? new Expr(file, test) : Expr.new(file, test);
        return {
          kind: ExprKindTag.Cond,
          test: x,
          yes: plain ? new Expr(file, yes) : Expr.new(file, yes),
          no: plain ? new Expr(file, no) : Expr.new(file, no),
        };
      }
      case HirExprKindTag.Spread: {
        const operand = kind.value;
        return { kind: ExprKindTag.Spread, value: plain ? new Expr(file, operand) : Expr.new(file, operand) };
      }
      case HirExprKindTag.Await: {
        const operand = kind.value;
        return { kind: ExprKindTag.Await, value: plain ? new Expr(file, operand) : Expr.new(file, operand) };
      }
      case HirExprKindTag.Yield: {
        const { value, star } = kind;
        const expr = value < file.hir.exprs.length ? (plain ? new Expr(file, value) : Expr.new(file, value)) : null;
        return { kind: ExprKindTag.Yield, value: expr, star };
      }
      case HirExprKindTag.As: {
        const { expr, ty } = kind;
        return { kind: ExprKindTag.As, expr: plain ? new Expr(file, expr) : Expr.new(file, expr), ty: TypeNode.new(file, ty) };
      }
      case HirExprKindTag.Satisfies: {
        const { expr, ty } = kind;
        return { kind: ExprKindTag.Satisfies, expr: plain ? new Expr(file, expr) : Expr.new(file, expr), ty: TypeNode.new(file, ty) };
      }
      case HirExprKindTag.AsConst: {
        const operand = kind.value;
        return { kind: ExprKindTag.AsConst, value: plain ? new Expr(file, operand) : Expr.new(file, operand) };
      }
      case HirExprKindTag.NonNull: {
        const operand = kind.value;
        return { kind: ExprKindTag.NonNull, value: plain ? new Expr(file, operand) : Expr.new(file, operand) };
      }
      case HirExprKindTag.Instantiation: {
        const { expr, typeArgs } = kind;
        return {
          kind: ExprKindTag.Instantiation,
          expr: plain ? new Expr(file, expr) : Expr.new(file, expr),
          typeArgs: List.ids<TypeNode, TypeNodeId>(file, file.hir.listAt(typeArgs)),
        };
      }
      case HirExprKindTag.Jsx: {
        const jsx = kind.value;
        return { kind: ExprKindTag.Jsx, value: Jsx.new(file, jsx, this) };
      }
      case HirExprKindTag.ImportCall:
        return { kind: ExprKindTag.ImportCall, args: List.ids<Expr, ExprId>(file, kind.args) };
      case HirExprKindTag.ImportMeta:
        return { kind: ExprKindTag.ImportMeta };
      case HirExprKindTag.NewTarget:
        return { kind: ExprKindTag.NewTarget };
    }
  }

  toTsNode(): TsNode {
    return this.tsNode();
  }

  toType(): Type {
    return this.typeAtLocation();
  }

  /** `services.getTypeAtLocation(node)` */
  typeAtLocation(): Type {
    return this.locateForType(fileOf(this)).getTypeAtLocation();
  }

  /** `services.getSymbolAtLocation(node)` */
  tsSymbol(): TsSymbol | null {
    return this.locate(fileOf(this)).getSymbolAtLocation();
  }

  /** `services.esTreeNodeToTSNodeMap.get(node)` */
  tsNode(): TsNode {
    return this.locate(fileOf(this));
  }

  kindOfPrivateIdentifier(name: SemaAtom): ExprKind {
    "use noinline";
    return { kind: ExprKindTag.PrivateIdentifier, value: privateName(this.file, name) };
  }

  /** The kind of an expression that the HIR stores as the string `text` but that may not be a plain string literal. */
  kindOfString(raw: SemaHirExpr, text: SemaAtom): ExprKind {
    "use noinline";
    const file = this.file;
    if (isBacktickString(file, this.id, raw)) return { kind: ExprKindTag.Template, value: new Template(this, EMPTY_ID_LIST, text) };
    const value = astName(file, text);
    if (!isJsxAttributeString(file, this.id)) return { kind: ExprKindTag.String, value };
    const isEspree = file.language.parser === Parser.Espree;
    const cow = unescape(value.bytes(), isEspree);
    const cowName = cow.kind === CowKind.Borrowed ? value : astName(file, file.atoms.intern(cow.value.bytes()));
    return { kind: ExprKindTag.String, value: cowName };
  }

  /** The kind without its payload. Rules listen for tags. */
  tag(): ExprTag {
    "use inline";
    const raw = this.tryRaw();
    return raw !== null ? exprTag(this.file, this.id, raw) : ExprTag.Missing;
  }

  /**
   * True for text between a JSX element's tags, which is ESLint's `JSXText`. Its kind is `String` and its value is
   * the text's runtime value: whitespace around line breaks is removed, and `&amp;` and the like are decoded.
   * `Expr.text` is the source text.
   */
  isJsxText(): boolean {
    return isJsxText(this.file, this.id);
  }

  /**
   * True for a string that's a JSX attribute's value, without braces. Its value has `&amp;` and the like decoded,
   * which oxlint doesn't do.
   */
  isJsxAttributeString(): boolean {
    "use inline";
    return this.asString() !== null && isJsxAttributeString(this.file, this.id);
  }

  /**
   * `services.getTypeAtLocation(node)`: the expression's type at that position, narrowed by control flow. A
   * literal's type is the literal type.
   */
  ty(): Type {
    return this.typeAtLocation();
  }

  /**
   * The type of a call, a `new` or a tagged template without a contextual type, so no type argument is inferred from
   * its position. The call is re-resolved every time.
   */
  contextFreeTypeOfFreshlyResolvedCall(): Type {
    return this.tsNode().getContextFreeTypeOfFreshlyResolvedCall();
  }

  /**
   * The `value` of ESLint's `JSXText`: the source text, including all whitespace, with `&amp;` and the like decoded.
   * `null` if it isn't [JSX text](Expr::is_jsx_text). espree replaces each `\r\n` with `\n`.
   */
  jsxTextValue(): Cow<Bytes, Pinned<Buf>> | null {
    const isEspree = this.file.language.parser === Parser.Espree;
    return this.isJsxText() ? jsxTextValueOf(this.text(), isEspree) : null;
  }

  /**
   * True for the name in a JSX tag, or a part of it: the `a`, `a.b` and `a.b.c` of `<a.b.c>`. In ESLint that's a
   * `JSXIdentifier`, `JSXMemberExpression` or `JSXNamespacedName`, not an `Identifier` or `MemberExpression`.
   */
  isJsxTagName(): boolean {
    if (this.file.hir.jsx.length === 0) return false;
    const parent2 = this.parent();
    if (parent2.kind !== NodeKind.Expr) return false;
    const parent = parent2.value;
    const kind = parent.kind();
    if (kind.kind === ExprKindTag.Dot) {
      const raw = this.tryRaw();
      return raw !== null && isInJsxTagWithDots(this.file, raw.pos);
    }
    if (kind.kind === ExprKindTag.Jsx) {
      const jsx = kind.value;
      return jsx.tag()?.eq2(this) === true || jsx.closeTag()?.eq2(this) === true;
    }
    return false;
  }

  /**
   * `checker.getContextualType(node)`: the type the expression's position expects. It uses
   * `Locate::locateForType`, so for `/** @type {T} * / (e)` it's what is expected of the whole cast. What's
   * expected of the `e` is `T`. A rule about a literal's contents wants that instead:
   * `e.tsNode().getContextualType()`.
   */
  contextualType(): Type | null {
    return this.locateForType(this.file).getContextualType();
  }

  /**
   * `checker.getResolvedSignature(node)`: the overload that a call, a `new`, a tagged template or a JSX element
   * resolves to. `null` if the callee is untyped or the call has an error.
   */
  resolvedSignature(): Signature | null {
    return this.tsNode().getResolvedSignature();
  }

  /** `Locate::locateForType` */
  tsNodeForType(): TsNode {
    return this.locateForType(this.file);
  }

  /** Excludes the parentheses around it. */
  span(): Span {
    const file = this.file;
    const raw = this.tryRaw();
    if (raw === null) return Span.default();
    const tagBit = spanKind(exprKindTag(raw.kind));
    // This is inlined into every caller, so it's a few bit tests instead of a jump table over the kinds.
    const isHirSpanExact =
      (tagBit & (spanKind(ExprTag.Ident) | spanKind(ExprTag.Dot))) !== 0n
        ? hasNoUnicodeEscapeIn(file, raw.pos, raw.end)
        : (tagBit & (spanKind(ExprTag.Spread) | spanKind(ExprTag.String))) !== 0n
          ? file.hir.jsx.length === 0
          : (tagBit & (spanKind(ExprTag.Class) | spanKind(ExprTag.Fn))) === 0n;
    if (isHirSpanExact) return Span.new(raw.pos, raw.end);
    return this.correctedSpan();
  }

  /**
   * The expression with its parentheses, as TypeScript's `ParenthesizedExpression`. The type of
   * `/** @type {T} * / (e)` is `T`.
   */
  tsNodeWithParentheses(): TsNode {
    "use inline";
    const outermost = withJsdocCasts(this.file, this.id);
    return locationLocate(Location.from({ kind: RowKind.Parenthesized, value: outermost }), this.file);
  }

  correctedSpan(): Span {
    "use noinline";
    const raw = this.tryRaw();
    if (raw !== null && raw.kind.kind === HirExprKindTag.Spread) {
      const { pos, end } = raw;
      if (!(pos < this.file.hir.text.length && this.file.hir.text[pos] === ch("."))) {
        // The HIR doesn't record where the `...e` of a JSX child `{...e}` starts.
        const jsxContainerSpan = this.jsxContainerSpan();
        const start = jsxContainerSpan !== null ? skipTrivia(this.file.hir.text, (jsxContainerSpan.start + 1) >>> 0) : pos;
        return Span.new(start, end);
      }
    }
    if (raw !== null && raw.kind.kind === HirExprKindTag.Ident) {
      const { pos, end } = raw;
      return Span.new(pos, endOfIdentifier(this.file, pos, end));
    }
    if (raw !== null && raw.kind.kind === HirExprKindTag.Dot) {
      const { pos, end } = raw;
      const namePos = this.file.hir.namePos(this.id);
      return Span.new(pos, endOfIdentifier(this.file, namePos, end));
    }
    if (raw !== null && raw.kind.kind === HirExprKindTag.Class) {
      const c = raw.kind.value;
      const end = raw.end;
      // A class expression includes its decorators.
      return Span.new(Class.new(this.file, c).start(), end);
    }
    if (raw !== null && raw.kind.kind === HirExprKindTag.Fn) {
      const f = raw.kind.value;
      const { pos, end } = raw;
      // A method's function starts at its type parameters, but the HIR starts it at the `(`.
      if (f < this.file.hir.fns.length) {
        const func = this.file.hir.fns[f];
        if (!func.typeParams.isEmpty() && func.anchor === pos) return Span.new(Func.new(this.file, f).startOfParams(), end);
      }
      return Span.new(pos, end);
    }
    if (raw !== null && raw.kind.kind === HirExprKindTag.String) {
      const { pos, end } = raw;
      if (
        this.file.hir.jsx.length !== 0 &&
        !(pos < this.file.hir.text.length && (this.file.hir.text[pos] === 34 || this.file.hir.text[pos] === 39)) &&
        isJsxAttributeString(this.file, this.id)
      ) {
        // The HIR treats the `\"` at the end of a JSX attribute value as an escape.
        const text = this.file.hir.text;
        const at = (end - 1) >>> 0;
        const quote = at < text.length ? text[at] : ch('"');
        const before = pos <= text.length ? cut(text, 0, pos) : NOTHING;
        const lastIndex = immutableLastIndexOfChar(before, quote);
        const start = lastIndex !== null ? lastIndex >>> 0 : pos;
        return Span.new(start, end);
      }
    }
    if (raw !== null) return Span.new(raw.pos, raw.end);
    return Span.default();
  }

  getStaticName(): Bytes | null {
    const kind = this.kind();
    switch (kind.kind) {
      case ExprKindTag.Ident:
        return kind.value.bytes();
      case ExprKindTag.PrivateIdentifier: {
        const name = kind.value;
        return stripPrefix(name.bytes(), "#");
      }
      case ExprKindTag.String: {
        const value = kind.value;
        if (!this.isJsxText()) return value.bytes();
        break;
      }
    }
    return null;
  }

  /** The parentheses around it, innermost first. */
  parens(): Lasting<Span[]> {
    const parens = this.file.hir.parens;
    const all = pinned(new Vec<Span>(64));
    let id: ExprId = this.id;
    for (;;) {
      const first = partitionPoint(parens, 0, parens.length, p => p[0] < id);
      for (let i = first; i < parens.length; i++) {
        const p = parens[i];
        if (p[0] !== id) break;
        all.push(Span.new(p[1], p[2]));
      }
      // The HIR attaches the parentheses after a JSDoc cast to the cast.
      const cast = enclosingJsdocCast(this.file, id);
      if (cast !== null) id = cast;
      else return vecOf(all.all()).all();
    }
  }

  isParenthesized(): boolean {
    return isParenthesized(this.file, this.id);
  }

  /**
   * True for the `e` of `/** @type {T} * / (e)` or `/** @satisfies {T} * / (e)` in JavaScript, so [its type](Self::ty)
   * can't be inferred from its syntax.
   */
  hasJsdocCast(): boolean {
    return enclosingJsdocCast(this.file, this.id) !== null;
  }

  parent(): Node {
    const file = this.file;
    // The binder never records an expression as the parent of the `a.b` in the type `typeof a.b`.
    if (!file.hidesCasts) {
      const parentOfExpr = file.bound.parentOfExpr(this.id);
      if (parentOfExpr.kind === ParentKind.Expr) {
        const parent = parentOfExpr.value;
        if (parent < file.hir.exprs.length) {
          const raw = file.hir.exprs[parent];
          if (raw.kind.kind !== HirExprKindTag.TaggedTemplate) return { kind: NodeKind.Expr, value: new Expr(file, parent) };
        }
      }
    }
    return this.parentInGeneral();
  }

  /**
   * TypeScript 7 and tsgolint treat JavaScript's `/** @type {T} * / (e)` as `(e as T)`. Given the `e`, this returns
   * that `e as T`: an `ExprKind.As` in place of `e`, which no other accessor returns. Type-aware rules call it
   * before they inspect an operand's syntax, for example to descend into a `&&`, recognize a literal or walk up to a
   * test.
   *
   * For nested casts it returns the outermost one, whose `expr` is the `e` again, so calling this on that `expr` in
   * a loop never terminates. Returns `self` if there's no cast, and always with an ESLint config.
   */
  withJsdocCast(): Expr {
    "use inline";
    if (typesFollowJsdocCasts(this.file)) return new Expr(this.file, withJsdocCasts(this.file, this.id));
    return this;
  }

  /** Handles the most common parents that aren't expressions. */
  parentInGeneral(): Node {
    const file = this.file;
    if (!file.hidesCasts) {
      const hasNoTypeQueries = file.bound.typeQueryOperands.length === 0;
      const parentOfExpr = file.bound.parentOfExpr(this.id);
      switch (parentOfExpr.kind) {
        case ParentKind.VarInit:
          return { kind: NodeKind.VarDecl, value: VarDecl.new(file, parentOfExpr.value) };
        case ParentKind.Prop: {
          const p = parentOfExpr.value;
          if (file.hir.importAttributes.length === 0) return { kind: NodeKind.Prop, value: Prop.new(file, p) };
          break;
        }
        case ParentKind.Stmt: {
          const s = parentOfExpr.value;
          if (
            s >= file.hir.stmts.length || (s < file.hir.stmts.length && file.hir.stmts[s].kind.kind === StmtKindTag.Expr)
              ? hasNoTypeQueries && isClearlyNotWrapper(file, s)
              : true
          ) {
            return { kind: NodeKind.Stmt, value: StmtStmt.new(file, s) };
          }
          break;
        }
        case ParentKind.FnBody: {
          const f = parentOfExpr.value;
          if (hasNoTypeQueries) return { kind: NodeKind.Func, value: Func.new(file, f) };
          break;
        }
        case ParentKind.MemberInit: {
          const m = parentOfExpr.value;
          if (hasNoTypeQueries) return { kind: NodeKind.Member, value: Member.new(file, m) };
          break;
        }
      }
    }
    return this.parentInRareCases();
  }

  /** Includes all the parentheses around it. */
  outerSpan(): Span {
    "use inline";
    if (this.isParenthesized()) {
      const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(this.parens());
      const left = ref.value;
      if (left.length > 0) ref.value = subarray(left, 0, left.length - 1);
      return left.length > 0 ? left[left.length - 1] : this.span();
    }
    return this.span();
  }

  isMissing(): boolean {
    return this.tag() === ExprTag.Missing;
  }

  /** True if its kind never has children. */
  isNameOrLiteral(): boolean {
    "use inline";
    // A string in the HIR can be a template, but only one without substitutions.
    const raw = this.tryRaw();
    return raw === null || (KINDS & isNameOrLiteralKind(exprKindTag(raw.kind))) !== 0n;
  }

  parentInRareCases(): Node {
    "use noinline";
    const file = this.file;
    const { hir, bound } = file;
    // Few files have a `typeof` in a type.
    const inTypeQuery =
      bound.typeQueryOperands.length !== 0 && !(searchBy(bound.typeQueryOperands, x => exprIdCmp(x, this.id)) instanceof ThrownUsize);
    const ty = inTypeQuery ? parents(file).ofTypeQueryOperand(this.id) : undefined;
    if (ty !== undefined && ty !== null) return { kind: NodeKind.Type, value: TypeNode.new(file, ty) };
    const id = withJsdocCasts(file, this.id);
    const parent = bound.parentOfExpr(id);
    if (parent.kind === ParentKind.Expr) {
      const parent2 = parent.value;
      // A tagged template's substitutions are children of the template.
      const exprKind = parent2 < hir.exprs.length ? hir.exprs[parent2].kind : null;
      if (exprKind !== null && exprKind.kind === HirExprKindTag.TaggedTemplate) {
        const c = exprKind.value;
        const template = templateIn(hir.taggedTemplates, c);
        if (c < hir.calls.length) {
          const call = hir.calls[c];
          if (call.callee !== id && template !== id) return { kind: NodeKind.Expr, value: Expr.new(file, template) };
        }
        return { kind: NodeKind.Expr, value: Expr.new(file, parent2) };
      }
      return { kind: NodeKind.Expr, value: Expr.new(file, parent2) };
    }
    return nodeFromBinderParent(file, parent);
  }

  /** The name, if it's an identifier. */
  asIdent(): Name | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Ident) {
      const name = kind.value;
      return astName(this.file, name);
    }
    return null;
  }

  /** True if it's the identifier `name`. */
  isIdent(name: string): boolean {
    return this.asIdent()?.is(name) === true;
  }

  /** The value, if it's a string literal. */
  asString(): Name | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const file = this.file;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.String) {
      const text = kind.value;
      const at = raw.pos;
      if (at < file.hir.text.length && (file.hir.text[at] === ch('"') || file.hir.text[at] === ch("'")) && file.hir.jsx.length === 0)
        return astName(file, text);
      return this.asStringSlow(raw, text);
    }
    if (kind.kind === HirExprKindTag.JsxText) {
      const text = kind.value;
      return astName(file, text);
    }
    return null;
  }

  asStringSlow(raw: SemaHirExpr, text: SemaAtom): Name | null {
    "use noinline";
    const kindOfString = this.kindOfString(raw, text);
    if (kindOfString.kind === ExprKindTag.String) return kindOfString.value;
    return null;
  }

  asCall(): Call | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Call) {
      const call = kind.value;
      return Call.new(this.file, call);
    }
    return null;
  }

  asFn(): Func | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Fn) {
      const func = kind.value;
      return Func.new(this.file, func);
    }
    return null;
  }

  asClass(): Class | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Class) {
      const class_ = kind.value;
      return Class.new(this.file, class_);
    }
    return null;
  }

  /** The call of a `New`. */
  asNew(): Call | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.New) {
      const call = kind.value;
      return Call.new(this.file, call);
    }
    return null;
  }

  /** The call of a `TaggedTemplate`. */
  asTaggedTemplate(): Call | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.TaggedTemplate) {
      const call = kind.value;
      return Call.new(this.file, call);
    }
    return null;
  }

  /** The `obj`, `name` and `chain` of a `Dot`. */
  asDot(): [Expr, Ident, Chain] | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Dot) {
      const { obj, name, chain } = kind;
      return [Expr.new(this.file, obj), memberName(this.file, name, this.file.hir.namePos(this.id)), chain];
    }
    return null;
  }

  /** The `obj`, `index` and `chain` of an `Index`. */
  asIndex(): [Expr, Expr, Chain] | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Index) {
      const { obj, index, chain } = kind;
      return [Expr.new(this.file, obj), Expr.new(this.file, index), chain];
    }
    return null;
  }

  /** The `op` and `operand` of a `Unary`. */
  asUnary(): [UnOp, Expr] | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Unary) {
      const { op, operand } = kind;
      return [op, Expr.new(this.file, operand)];
    }
    return null;
  }

  /** The `op`, `left` and `right` of a `Binary`. */
  asBinary(): [BinOp, Expr, Expr] | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Binary) {
      const { op, left, right } = kind;
      return [op, Expr.new(this.file, left), Expr.new(this.file, right)];
    }
    return null;
  }

  /** The `op`, `target` and `value` of an `Assign`. */
  asAssign(): [BinOp | null, Expr, Expr] | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Assign) {
      const op = kind.op !== 255 ? (kind.op as BinOp) : null;
      const { target, value } = kind;
      return [op, Expr.new(this.file, target), Expr.new(this.file, value)];
    }
    return null;
  }

  /** The `test`, `yes` and `no` of a `Cond`. */
  asCond(): [Expr, Expr, Expr] | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Cond) {
      const { test, branches } = kind;
      const branches2 = this.file.hir.branches(branches);
      const { yes, no } = branches2;
      return [Expr.new(this.file, test), Expr.new(this.file, yes), Expr.new(this.file, no)];
    }
    return null;
  }

  /** The elements of an `Array`. */
  asArray(): List<Expr> | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Array) {
      const elements = kind.value;
      return List.ids<Expr, ExprId>(this.file, elements);
    }
    return null;
  }

  /** The properties of an `Object`. */
  asObject(): List<Prop> | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Object) {
      const props = kind.value;
      return List.run<Prop, PropId>(this.file, props);
    }
    return null;
  }

  /**
   * The import, export or import type whose attributes are this `{ .. }`, like the `import a from "a" with {}`
   * around the `{}`. Such an object isn't a node in the tree, and its [parent](Expr::parent) is the file.
   */
  ownerOfImportAttributes(): Node | null {
    if (this.file.hir.importAttributes.length === 0) return null;
    return parents(this.file).ofImportAttributes(this.file, this.id);
  }

  asTemplate(): Template | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    let exprs: IdList<ExprId>;
    let onlyText: u32 | null;
    if (kind.kind === HirExprKindTag.Template) {
      exprs = kind.exprs;
      onlyText = null;
    } else {
      if (kind.kind === HirExprKindTag.String && isBacktickString(this.file, this.id, raw)) {
        const text = kind.value;
        exprs = EMPTY_ID_LIST;
        onlyText = text;
      } else {
        return null;
      }
    }
    return new Template(this, exprs, onlyText);
  }

  asNumber(): number | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Number) {
      const at = kind.value;
      return fileNumber(this.file, at);
    }
    return null;
  }

  asRegex(): Expr | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    if (raw.kind.kind === HirExprKindTag.Regex) return this;
    return null;
  }

  /** The `args` of an `ImportCall`. */
  asImportCall(): List<Expr> | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.ImportCall) {
      const args = kind.args;
      return List.ids<Expr, ExprId>(this.file, args);
    }
    return null;
  }

  /** The name of a `PrivateIdentifier`, including the `#`. */
  asPrivateIdentifier(): Name | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.PrivateIdentifier) {
      const name = kind.value;
      return privateName(this.file, name);
    }
    return null;
  }

  /** The operand of a `Spread`. */
  asSpread(): Expr | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Spread) {
      const operand = kind.value;
      return Expr.new(this.file, operand);
    }
    return null;
  }

  /** The `expr` and `ty` of a `Satisfies`. */
  asSatisfies(): [Expr, TypeNode] | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Satisfies) {
      const { expr, ty } = kind;
      return [Expr.new(this.file, expr), TypeNode.new(this.file, ty)];
    }
    return null;
  }

  asBigint(): Name | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.BigInt) {
      const text = kind.value;
      return astName(this.file, text);
    }
    return null;
  }

  /** The `value` and `star` of a `Yield`. */
  asYield(): [Expr | null, boolean] | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Yield) {
      const { value, star } = kind;
      return [Expr.some(this.file, value), star];
    }
    return null;
  }

  /** The call, if it's a `Call` or a `New`. */
  asCallOrNew(): Call | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Call || kind.kind === HirExprKindTag.New) {
      const call = kind.value;
      return Call.new(this.file, call);
    }
    return null;
  }

  /** The call, if it's a `Call`, a `New` or a `TaggedTemplate`. */
  asCallLike(): Call | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Call || kind.kind === HirExprKindTag.New || kind.kind === HirExprKindTag.TaggedTemplate) {
      const call = kind.value;
      return Call.new(this.file, call);
    }
    return null;
  }

  /** The callee of a `Call` or a `New`. */
  callee(): Expr | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Call || kind.kind === HirExprKindTag.New) {
      const call = kind.value;
      return Call.new(this.file, call).callee();
    }
    return null;
  }

  /** The `obj` of a `Dot` or an `Index`. */
  object(): Expr | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Dot || kind.kind === HirExprKindTag.Index) {
      const obj = kind.obj;
      return Expr.new(this.file, obj);
    }
    return null;
  }

  /** The `index` of an `Index`. */
  index(): Expr | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Index) {
      const index = kind.index;
      return Expr.new(this.file, index);
    }
    return null;
  }

  /** The `name` of a `Dot`. */
  memberName(): Ident | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Dot) {
      const name = kind.name;
      return memberName(this.file, name, this.file.hir.namePos(this.id));
    }
    return null;
  }

  /** The start of a `Dot`'s `name`. */
  memberNameStart(): u32 | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    if (raw.kind.kind === HirExprKindTag.Dot) return this.file.hir.namePos(this.id);
    return null;
  }

  /** `obj.#name` */
  isPrivateMember(): boolean {
    const raw = this.tryRaw();
    if (raw !== null && raw.kind.kind === HirExprKindTag.Dot) {
      const at = this.file.hir.namePos(this.id);
      if (at < this.file.hir.text.length && this.file.hir.text[at] === ch("#")) return true;
    }
    return false;
  }

  /** The operator of a `Binary`. */
  binaryOp(): BinOp | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Binary) return kind.op;
    return null;
  }

  /** The operator of a `Unary`. */
  unaryOp(): UnOp | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Unary) return kind.op;
    return null;
  }

  /** The operator of an `Assign`. `Some(None)` for plain `=`. */
  assignOp(): BinOp | null | undefined {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return undefined;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Assign) {
      const op = kind.op !== 255 ? (kind.op as BinOp) : null;
      return op;
    }
    return undefined;
  }

  static new(file: File, id: ExprId): Expr {
    return new Expr(file, unwrapJsdocCasts(file, id));
  }

  /** The `left` of a `Binary`, the `target` of an `Assign`. */
  left(): Expr | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Binary || kind.kind === HirExprKindTag.Assign) {
      const left = kind.kind === HirExprKindTag.Binary ? kind.left : kind.kind === HirExprKindTag.Assign ? kind.target : unreachable();
      return Expr.new(this.file, left);
    }
    return null;
  }

  /** The `right` of a `Binary`, the `value` of an `Assign`. */
  right(): Expr | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirExprKindTag.Binary || kind.kind === HirExprKindTag.Assign) {
      const right = kind.kind === HirExprKindTag.Binary ? kind.right : kind.kind === HirExprKindTag.Assign ? kind.value : unreachable();
      return Expr.new(this.file, right);
    }
    return null;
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

  /**
   * The single operand of a `Unary`, an `Await`, a `Spread`, a `NonNull`, an `As`, an `AsConst`, a `Satisfies` or an
   * `Instantiation`.
   */
  operand(): Expr | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    {
      let operand: ExprId;
      switch (kind.kind) {
        case HirExprKindTag.Unary:
          operand = kind.operand;
          break;
        case HirExprKindTag.Await:
          operand = kind.value;
          break;
        case HirExprKindTag.Spread:
          operand = kind.value;
          break;
        case HirExprKindTag.NonNull:
          operand = kind.value;
          break;
        case HirExprKindTag.AsConst:
          operand = kind.value;
          break;
        case HirExprKindTag.As:
          operand = kind.expr;
          break;
        case HirExprKindTag.Satisfies:
          operand = kind.expr;
          break;
        case HirExprKindTag.Instantiation:
          operand = kind.expr;
          break;
        default:
          return null;
      }
      return Expr.new(this.file, operand);
    }
  }

  eq2(other: Expr): boolean {
    return this.id === other.id;
  }

  /** `<T>e` or `<const>e`, as opposed to `e as T`. */
  isAngleBracketAssertion(): boolean {
    const kind = this.kind();
    if (kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.AsConst) {
      const expr = kind.kind === ExprKindTag.As ? kind.expr : kind.kind === ExprKindTag.AsConst ? kind.value : unreachable();
      return this.span().start < expr.outerSpan().start;
    }
    return false;
  }

  hash2(state: Pinned<FxHasher>): void {
    u32Hash(this.id, state);
  }

  /** `a?.b`, `a?.[b]`, `a?.()`: this expression itself has the `?.`. */
  isOptional(): boolean {
    "use inline";
    return this.chain() === Chain.Start;
  }

  static fromRaw(file: File, id: u32): Expr {
    return Expr.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.exprs.length;
  }

  /** Its position in an optional chain. */
  chain(): Chain {
    const raw = this.tryRaw();
    const exprKind = raw !== null ? raw.kind : null;
    if (exprKind !== null && (exprKind.kind === HirExprKindTag.Dot || exprKind.kind === HirExprKindTag.Index)) return exprKind.chain;
    if (exprKind !== null && exprKind.kind === HirExprKindTag.Call) {
      const call = exprKind.value;
      return Call.new(this.file, call).chain();
    }
    return Chain.No;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  /** The span of the operator of a `Unary`, a `Binary` or an `Assign`. */
  operatorSpan(): Span | null {
    const text = this.file.hir.text;
    const kind = this.kind();
    switch (kind.kind) {
      case ExprKindTag.Unary: {
        if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
          const op = kind.op;
          const start = skipTrivia(text, kind.operand.outerSpan().end);
          return Span.new(start, (start + (unOpText(op).length >>> 0)) >>> 0);
        }
        const op = kind.op;
        const start = this.span().start;
        return Span.new(start, (start + (unOpText(op).length >>> 0)) >>> 0);
      }
      case ExprKindTag.Binary: {
        const op = kind.op;
        const start = skipTrivia(text, kind.left.outerSpan().end);
        return Span.new(start, (start + (binOpText(op).length >>> 0)) >>> 0);
      }
      case ExprKindTag.Assign: {
        const op = kind.op !== 255 ? (kind.op as BinOp) : null;
        const start = skipTrivia(text, kind.target.outerSpan().end);
        return Span.new(start, (start + (((op !== null ? binOpText(op).length : 0) + 1) >>> 0)) >>> 0);
      }
      default:
        return null;
    }
  }

  static some(file: File, id: ExprId): Expr | null {
    "use inline";
    return id < file.hir.exprs.length ? Expr.new(file, id) : null;
  }

  /**
   * The span of the JSX `{e}` that wraps it. The braces of `{...e}` belong to the `Spread`, and those of `{}` to the
   * `Missing`.
   */
  jsxContainerSpan(): Span | null {
    const braces = this.file.hir.jsxExpressions;
    const result = searchBy(braces, x => {
      return orderOf(x[0], this.id);
    });
    if (!!(result instanceof ThrownUsize)) return null;
    return Span.new(braces[result][1], braces[result][2]);
  }

  /**
   * True if it's part of an optional chain, meaning it isn't evaluated when its own `?.` or one to its left finds
   * `null` or `undefined`. In `a?.b.c!` that's `a?.b`, `a?.b.c` and `a?.b.c!`. In `(a?.b).c` it's only `a?.b`,
   * because parentheses end a chain.
   */
  isInOptionalChain(): boolean {
    let at: Expr = this;
    for (;;) {
      const raw = at.tryRaw();
      if (!(raw !== null && raw.kind.kind === HirExprKindTag.NonNull)) break;
      const operand = raw.kind.value;
      at = Expr.new(this.file, operand);
      if (at.isParenthesized()) return false;
    }
    return at.chain() !== Chain.No;
  }

  tryRaw(): SemaHirExpr | null {
    "use inline";
    const at = this.id;
    return at < this.file.hir.exprs.length ? this.file.hir.exprs[at] : null;
  }

  /**
   * True if it's a whole optional chain. That's where ESLint wraps the `MemberExpression`, `CallExpression` or
   * `TSNonNullExpression` in a `ChainExpression` with the same range.
   */
  isChainRoot(): boolean {
    "use inline";
    return this.isInOptionalChain() && this.endsOptionalChain();
  }

  /** True if the optional chain it's part of ends here. */
  endsOptionalChain(): boolean {
    const parent2 = this.parent();
    if (parent2.kind !== NodeKind.Expr) return true;
    const parent = parent2.value;
    const tag = parent.tag();
    let continues: boolean;
    switch (tag) {
      case ExprTag.Dot:
      case ExprTag.Index:
        continues = parent.object()?.eq2(this) === true;
        break;
      case ExprTag.Call:
        continues = parent.callee()?.eq2(this) === true;
        break;
      case ExprTag.NonNull:
        continues = true;
        break;
      default:
        continues = false;
    }
    return !continues || this.isParenthesized();
  }

  /**
   * True if it's a destructuring assignment target or part of one: the `[a, b]` of `[a, b] = c`, the `{ a }` of
   * `for ({ a } of b)`, and inside these a default like `a = 1` and a rest like `...a`. ESLint calls such an
   * `Array`, `Object`, `Assign` or `Spread` an `ArrayPattern`, `ObjectPattern`, `AssignmentPattern` or
   * `RestElement`. Anything in parentheses is an ordinary expression.
   */
  isAssignmentTarget(): boolean {
    let container: ExprId | null = null;
    const ref = new Ref<u32 | null>(container);
    const answer = this.isAssignmentTargetUncached(ref);
    container = ref.value;
    // The enclosing array or object has the same answer, and so does everything else in it. Caching it keeps nested
    // elements from walking up to the root every time.
    if (container !== null) this.file.lazy.lastAssignmentTarget = [container, answer];
    return answer;
  }

  /** `container` is set to the enclosing array or object. */
  isAssignmentTargetUncached(container: Ref<ExprId | null>): boolean {
    "use inline";
    let at: Expr = this;
    for (;;) {
      if (container.value !== null) {
        const lastAssignmentTarget = this.file.lazy.lastAssignmentTarget;
        if (lastAssignmentTarget !== null) {
          const [last, answer] = lastAssignmentTarget;
          if (last === at.id) return answer;
        }
      }
      if (at.isParenthesized()) return false;
      const parent = at.parent();
      let expr: Expr;
      switch (parent.kind) {
        case NodeKind.Expr: {
          const parent2 = parent.value;
          const tag = parent2.tag();
          if (tag === ExprTag.Assign) return parent2.left()?.eq2(at) === true;
          if (tag === ExprTag.Array || tag === ExprTag.Spread) expr = parent2;
          else return false;
          break;
        }
        case NodeKind.Prop: {
          const prop = parent.value;
          if (prop.value()?.eq2(at) === true && !prop.isJsxAttribute()) {
            const parent = prop.parent();
            if (parent.kind === NodeKind.Expr) expr = parent.value;
            else return false;
            break;
          }
          return false;
        }
        case NodeKind.Stmt: {
          const parent2 = parent.value;
          const raw = parent2.tryRaw();
          const stmtKind = raw !== null ? raw.kind : null;
          if (stmtKind !== null && (stmtKind.kind === StmtKindTag.ForIn || stmtKind.kind === StmtKindTag.ForOf)) {
            const left = stmtKind.left;
            const expr = StmtStmt.new(this.file, left).asExpr();
            return expr !== null && expr.eq2(at);
          }
          return false;
        }
        default:
          return false;
      }
      at = expr;
      if (container.value === null) container.value = at.id;
    }
  }

  /**
   * True for the `a.b.c` of the type `typeof a.b.c`, or a part of it. In ESLint that's a `TSQualifiedName`, not a
   * `MemberExpression`.
   */
  isInTypeQuery(): boolean {
    "use inline";
    const operands = this.file.bound.typeQueryOperands;
    return operands.length !== 0 && !(searchBy(operands, x => exprIdCmp(x, this.id)) instanceof ThrownUsize);
  }

  /** The number of `!` in a `NonNull`, so 2 for `x!!`. 0 for anything else. */
  nonNullCount(): usize {
    if (this.tag() === ExprTag.NonNull) {
      const all = this.file.hir.nonNullEnds;
      const x = all.length === 0;
      let ends: Lasting<[ExprId, u32][]>;
      if (x) {
        ends = all;
      } else {
        const first = partitionPoint(all, 0, all.length, it => it[0] < this.id);
        const count = partitionPoint(all, first, all.length, it => it[0] === this.id);
        ends = subarray(all, first, first + count);
      }
      const start = this.span().start;
      const nonNullEnds = this.file.hir.nonNullEnds;
      const nonNullEndsX = nonNullEnds.length === 0;
      let ends2: Lasting<[ExprId, u32][]>;
      if (nonNullEndsX) {
        ends2 = nonNullEnds;
      } else {
        const first = partitionPoint(nonNullEnds, 0, nonNullEnds.length, it => it[0] < this.id);
        const count = partitionPoint(nonNullEnds, first, nonNullEnds.length, it => it[0] === this.id);
        ends2 = subarray(nonNullEnds, first, first + count);
      }
      const start2 = this.span().start;
      return ends2.length + 1;
    }
    return 0;
  }

  /**
   * Strips type-only wrappers: `e as T`, `<T>e`, `e as const`, `e satisfies T`, `e!`. Parentheses aren't nodes, so
   * `(e as T)!` also gives `e`.
   */
  skipTypeWrappers(): Expr {
    let at: Expr = this;
    for (;;) {
      const raw = at.tryRaw();
      const exprKind = raw !== null ? raw.kind : null;
      if (!(
        exprKind !== null &&
        (exprKind.kind === HirExprKindTag.As ||
          exprKind.kind === HirExprKindTag.Satisfies ||
          exprKind.kind === HirExprKindTag.AsConst ||
          exprKind.kind === HirExprKindTag.NonNull)
      ))
        break;
      const expr =
        exprKind.kind === HirExprKindTag.As
          ? exprKind.expr
          : exprKind.kind === HirExprKindTag.Satisfies
            ? exprKind.expr
            : exprKind.kind === HirExprKindTag.AsConst
              ? exprKind.value
              : exprKind.kind === HirExprKindTag.NonNull
                ? exprKind.value
                : unreachable();
      at = Expr.new(this.file, expr);
    }
    return at;
  }

  /** The `const` of `e as const` or `<const>e`, which is a `TSTypeReference` in ESLint. */
  constKeywordSpan(): Span | null {
    if (this.kind().kind !== ExprKindTag.AsConst) return null;
    const whole = this.span();
    if (this.isAngleBracketAssertion()) {
      const start = skipTrivia(this.file.hir.text, (whole.start + 1) >>> 0);
      return Span.new(start, (start + 5) >>> 0);
    }
    return Span.new(Math.max(whole.end - 5, 0), whole.end);
  }

  /** The two names of `import.meta` or `new.target`: ESLint's `meta` and `property`. */
  metaPropertySpans(): [Span, Span] | null {
    const tag = this.tag();
    let keyword: string;
    if (tag === ExprTag.ImportMeta) keyword = "import";
    else if (tag === ExprTag.NewTarget) keyword = "new";
    else return null;
    const text = this.file.hir.text;
    const whole = this.span();
    const meta = Span.new(whole.start, (whole.start + (keyword.length >>> 0)) >>> 0);
    const dot = skipTrivia(text, meta.end);
    return [meta, Span.new(skipTrivia(text, (dot + 1) >>> 0), whole.end)];
  }

  /** `import.defer(..)`, as opposed to `import(..)`. */
  isDeferredImportCall(): boolean {
    return this.importCallPhase() === "defer";
  }

  /** `"defer"` for `import.defer(..)`, `"source"` for `import.source(..)`. */
  importCallPhase(): string | null {
    const deferred = this.file.hir.deferredImportCalls;
    if (deferred.length === 0) return null;
    const kind = this.kind();
    if (kind.kind !== ExprKindTag.ImportCall) return null;
    const first = kind.args.first(Expr);
    if (first === null) return null;
    const text = this.file.hir.text;
    const dot = skipTrivia(text, (this.span().start + ("import".length >>> 0)) >>> 0);
    return deferred.some(x => x[0] === first.id) ? phaseAt(this.file, skipTrivia(text, (dot + 1) >>> 0)) : null;
  }

  /**
   * The comma operator's operands: `a`, `b` and `c` for `a, b, c`, which are the `expressions` of a single
   * `SequenceExpression` in ESLint. `(a, b), c` gives `(a, b)` and `c`. Anything else gives just itself.
   */
  sequence(): Vec<Expr> {
    const items = pinned(new Vec<Expr>(64));
    let at: Expr = this;
    for (;;) {
      const binary = at.asBinary();
      if (!(binary !== null && binary[0] === BinOp.Comma)) break;
      const [, left, right] = binary;
      if (!(at.eq2(this) || !at.isParenthesized())) break;
      items.push(right);
      at = left;
    }
    items.push(at);
    reversePart(items.room, 0, items.length);
    return items.moved();
  }

  split(): [Bytes, Bytes] {
    const text = this.text();
    const slash = immutableLastIndexOfChar(text, ch("/")) ?? 0;
    const from = slash + 1;
    return [1 <= slash && slash <= text.length ? cut(text, 1, slash) : NOTHING, from <= text.length ? cut(text, from) : NOTHING];
  }

  /** The source text between the slashes. */
  pattern(): Bytes {
    return this.split()[0];
  }

  flags(): Bytes {
    return this.split()[1];
  }

  /**
   * The value that an identifier refers to: what ESLint would resolve a value read at the
   * identifier's position to, whether or not ESLint creates a reference for it. `null` if
   * nothing in the file declares it, which includes a function's
   * [`arguments`](Symbol::is_implicit_arguments), or if the expression isn't an identifier.
   */
  symbol(): SemanticSymbol | null {
    if (this.asIdent() === null) return null;
    const file = this.file;
    const variableOfExpr = referenceList(file).variableOfExpr(this.id);
    if (variableOfExpr === null) return null;
    const symbol = SemanticSymbol.at(file, variableOfExpr);
    return !symbol.isImplicitArguments() ? symbol : null;
  }

  /**
   * The identifier as a reference, which tells whether it's read or written and what it resolves
   * to. The first one, if there are [several](Reference).
   */
  reference(): Reference | null {
    const file = this.file;
    if (this.asIdent() === null) return null;
    const raw = referenceList(file).at(this.span().start);
    if (raw === null) return null;
    const reference = new Reference(file, raw);
    return equalsReferenceSite(reference.raw.site, { kind: ReferenceSiteKind.Expr, value: this.id }) ? reference : null;
  }
}

/** The `name` of a `Dot`, which starts at `start`. */
function memberName(self: File, name: SemaAtom, start: u32): Ident {
  "use inline";
  if (manglesPrivateNames(self) && start < self.hir.text.length && self.hir.text[start] === ch("#"))
    return privateMemberName(self, name, start);
  return ident(self, name, start);
}

function privateMemberName(self: File, name: SemaAtom, start: u32): Ident {
  "use noinline";
  return ident(self, privateName(self, name).atom, start);
}

/** The HIR has a single flag for both import phases. The word at `pos` tells which one it is. */
export function phaseAt(self: File, pos: u32): string {
  const rest = pos <= self.hir.text.length ? cut(self.hir.text, pos) : NOTHING;
  const to = tokenLen(rest);
  if (to <= rest.length && isText(cut(rest, 0, to), "source")) return "source";
  return "defer";
}

/** The HIR's number at index `at`. */
function fileNumber(self: File, at: u32): number {
  "use inline";
  return at < self.hir.numbers.length ? self.hir.numbers[at] : floatOf(0x7ff8000000000000n);
}

/** The tag of the expression `id`, whose HIR node is `raw`. */
export function exprTag(self: File, id: ExprId, raw: SemaHirExpr): ExprTag {
  "use inline";
  const kind = raw.kind;
  if (kind.kind === HirExprKindTag.String && isBacktickString(self, id, raw)) return ExprTag.Template;
  return exprKindTag(kind);
}

/** True if `id`, which the HIR stores as the string `raw`, is a template without substitutions. */
function isBacktickString(self: File, id: ExprId, raw: SemaHirExpr): boolean {
  "use inline";
  const at = raw.pos;
  return at < self.hir.text.length && self.hir.text[at] === ch("`") && !isJsxText(self, id);
}

/** True if the string `id` is a JSX attribute's value, without braces. */
function isJsxAttributeString(self: File, id: ExprId): boolean {
  if (self.hir.jsx.length === 0) return false;
  const parentOfExpr = self.bound.parentOfExpr(id);
  if (parentOfExpr.kind !== ParentKind.Prop) return false;
  const prop = parentOfExpr.value;
  const holds =
    prop < self.hir.props.length && holdsFor(self.hir.props[prop], it => it.nameKind === NameKind.Jsx && it.kind !== PropKind.Spread);
  return (
    holds &&
    searchBy(self.hir.jsxExpressions, x => {
      return orderOf(x[0], id);
    }) instanceof ThrownUsize
  );
}

function isJsxText(self: File, id: ExprId): boolean {
  "use noinline";
  const expr = id < self.hir.exprs.length ? self.hir.exprs[id] : null;
  if (expr !== null && expr.kind.kind === HirExprKindTag.JsxText) return true;
  return false;
}

/** The operator's source text. */
export function binOpText(op: BinOp): string {
  switch (op) {
    case BinOp.Add:
      return "+";
    case BinOp.Sub:
      return "-";
    case BinOp.Mul:
      return "*";
    case BinOp.Div:
      return "/";
    case BinOp.Rem:
      return "%";
    case BinOp.Pow:
      return "**";
    case BinOp.Shl:
      return "<<";
    case BinOp.Shr:
      return ">>";
    case BinOp.UShr:
      return ">>>";
    case BinOp.BitAnd:
      return "&";
    case BinOp.BitOr:
      return "|";
    case BinOp.BitXor:
      return "^";
    case BinOp.Lt:
      return "<";
    case BinOp.Le:
      return "<=";
    case BinOp.Gt:
      return ">";
    case BinOp.Ge:
      return ">=";
    case BinOp.EqEq:
      return "==";
    case BinOp.NotEq:
      return "!=";
    case BinOp.EqEqEq:
      return "===";
    case BinOp.NotEqEq:
      return "!==";
    case BinOp.In:
      return "in";
    case BinOp.Instanceof:
      return "instanceof";
    case BinOp.And:
      return "&&";
    case BinOp.Or:
      return "||";
    case BinOp.Nullish:
      return "??";
    default:
      return ",";
  }
}

/** The operator's source text. */
export function unOpText(op: UnOp): string {
  switch (op) {
    case UnOp.Plus:
      return "+";
    case UnOp.Minus:
      return "-";
    case UnOp.BitNot:
      return "~";
    case UnOp.Not:
      return "!";
    case UnOp.Typeof:
      return "typeof";
    case UnOp.Void:
      return "void";
    case UnOp.Delete:
      return "delete";
    case UnOp.PreInc:
    case UnOp.PostInc:
      return "++";
    default:
      return "--";
  }
}

/** `=`, `+=`, `&&=`, .. */
export function assignOpText(op: BinOp | null): string {
  if (op === null) return "=";
  if (op !== null && op === BinOp.Add) return "+=";
  if (op !== null && op === BinOp.Sub) return "-=";
  if (op !== null && op === BinOp.Mul) return "*=";
  if (op !== null && op === BinOp.Div) return "/=";
  if (op !== null && op === BinOp.Rem) return "%=";
  if (op !== null && op === BinOp.Pow) return "**=";
  if (op !== null && op === BinOp.Shl) return "<<=";
  if (op !== null && op === BinOp.Shr) return ">>=";
  if (op !== null && op === BinOp.UShr) return ">>>=";
  if (op !== null && op === BinOp.BitAnd) return "&=";
  if (op !== null && op === BinOp.BitOr) return "|=";
  if (op !== null && op === BinOp.BitXor) return "^=";
  if (op !== null && op === BinOp.And) return "&&=";
  if (op !== null && op === BinOp.Or) return "||=";
  if (op !== null && op === BinOp.Nullish) return "??=";
  return "=";
}

/** `` `text${expr}text` `` */
export class Template implements Value {
  constructor(
    readonly expr: Expr,
    readonly exprs: IdList<ExprId>,
    /** The text of a template without substitutions, which the HIR stores as a string. */
    readonly onlyText: SemaAtom | null,
  ) {}

  /** The substitutions. */
  getExprs(): List<Expr> {
    "use inline";
    return List.ids<Expr, ExprId>(this.expr.file, this.exprs);
  }

  /** The number of text pieces, which is one more than the number of substitutions. */
  quasiCount(): usize {
    return this.exprs.len + 1;
  }

  /** The cooked value of text piece `i`. `None` if it has an invalid escape, which a tagged template allows. */
  cooked(i: usize): Name | null {
    "use inline";
    const scannerText = this.scannerText(i);
    return scannerText !== null && !hasInvalidEscape(this.raw(i)) ? scannerText : null;
  }

  /** Like [`Template::cooked`], but keeps an invalid escape as written, the way TypeScript's scanner does. */
  scannerText(i: usize): Name | null {
    const file = this.expr.file;
    const at = this.exprs.start + this.exprs.len + i;
    if (i >= this.quasiCount()) return null;
    const text = this.onlyText;
    if (text !== null) return nameIfSome(file, text);
    if (at >= file.hir.ids.length) return null;
    return nameIfSome(file, file.hir.ids[at]);
  }

  /** Text piece `i` with its delimiters: `` `a${ ``, `}b${`, `` }c` ``. */
  quasiSpan(i: usize): Span {
    const text = this.expr.file.hir.text;
    const whole = this.expr.span();
    const before = i >= 1 ? this.getExprs().get(i - 1, Expr) : null;
    const start = before !== null ? skipTrivia(text, before.outerSpan().end) : whole.start;
    const end = i < this.exprs.len ? templateTextEnd(text, (start + 1) >>> 0) : whole.end;
    return Span.new(start, end);
  }

  /** The source text of piece `i`, without its delimiters. */
  raw(i: usize): Bytes {
    const isLast = i + 1 === this.quasiCount();
    const span = this.quasiSpan(i).shrink(1, isLast ? 1 : 2);
    return slice(this.expr.file, span);
  }

  /** The value, if there are no substitutions. */
  asStatic(): Name | null {
    "use inline";
    const name = this.exprs.isEmpty() ? this.cooked(0) : undefined;
    return name !== undefined ? name : null;
  }
}

/**
 * True if the template text `raw` has an invalid escape: `\u` or `\x` without its digits, `\1` to `\9`, or `\0` before
 * a digit.
 */
function hasInvalidEscape(raw: Bytes): boolean {
  let rest = raw;
  for (;;) {
    const at = indexOfCharUsize(rest, ch("\\"));
    if (at === null) break;
    const from = at + 2;
    const after = from <= rest.length ? cut(rest, from) : NOTHING;
    const at2 = at + 1;
    let isValid: boolean;
    if (at2 < rest.length && rest[at2] === ch("x")) {
      const bytes: Bytes | null = 2 <= after.length ? cut(after, 0, 2) : null;
      isValid = bytes !== null && bytes.length !== 0 && bytes.every(x => isAsciiHexDigit(x));
    } else if (at2 < rest.length && rest[at2] === ch("u") && after.length > 0 && after[0] === ch("{")) {
      const index = indexOfCharUsize(after, ch("}"));
      const digits = index !== null ? (1 <= index && index <= after.length ? cut(after, 1, index) : null) : null;
      let holds: boolean = digits !== null && digits.length !== 0 && digits.every(x => isAsciiHexDigit(x));
      if (holds) {
        if (digits !== null) {
          let count = 0;
          let skips = true;
          for (const digit of digits) {
            if (skips && digit === ch("0")) continue;
            skips = false;
            count++;
          }
          holds = count < 6 || (count === 6 && startsWithText(cut(digits, digits.length - 6), "10"));
        } else {
          holds = false;
        }
      }
      isValid = holds;
    } else if (at2 < rest.length && rest[at2] === ch("u")) {
      const bytes: Bytes | null = 4 <= after.length ? cut(after, 0, 4) : null;
      isValid = bytes !== null && bytes.length !== 0 && bytes.every(x => isAsciiHexDigit(x));
    } else if (at2 < rest.length && rest[at2] === ch("0")) {
      isValid = !(after.length > 0 && isAsciiDigit(after[0]));
    } else if (at2 < rest.length && rest[at2] >= ch("1") && rest[at2] <= ch("9")) {
      isValid = false;
    } else {
      isValid = true;
    }
    if (!isValid) return true;
    rest = after;
  }
  return false;
}

/** The position just past the next `${` or closing backtick, searching from `at` inside a template's text. */
export function templateTextEnd(text: Bytes, at: u32): u32 {
  for (;;) {
    const rest = at <= text.length ? cut(text, at) : NOTHING;
    const found: usize | null = indexOfAny(rest, letters("\\$`"));
    if (found === null) return text.length >>> 0;
    at = (at + (found >>> 0)) >>> 0;
    switch (rest[found]) {
      case ch("\\"):
        at = (at + 2) >>> 0;
        break;
      case ch("$"): {
        const at2 = found + 1;
        if (at2 < rest.length && rest[at2] === ch("{")) return (at + 2) >>> 0;
        at = (at + 1) >>> 0;
        break;
      }
      default:
        return (at + 1) >>> 0;
    }
  }
}

/** `callee(args)`, `new callee(args)`, `` tag`template` `` */
export class Call implements Value {
  constructor(
    readonly file: File,
    readonly id: CallId,
  ) {}

  static new(file: File, id: CallId): Call {
    return new Call(file, id);
  }

  raw(): SemaHirCall | null {
    "use inline";
    const at = this.id;
    return at < this.file.hir.calls.length ? this.file.hir.calls[at] : null;
  }

  callee(): Expr {
    "use inline";
    const raw = this.raw();
    return Expr.new(this.file, raw !== null ? raw.callee : EXPR_ID_NONE);
  }

  args(): List<Expr> {
    "use inline";
    const call = this.raw();
    if (call !== null) return List.ids<Expr, ExprId>(this.file, call.args);
    return List.empty(this.file);
  }

  typeArgs(): List<TypeNode> {
    const call = this.raw();
    if (call !== null) return List.ids<TypeNode, TypeNodeId>(this.file, this.file.hir.listAt(call.typeArgs));
    return List.empty(this.file);
  }

  chain(): Chain {
    "use inline";
    const raw = this.raw();
    return raw !== null ? raw.chain : Chain.No;
  }

  /** `callee?.(args)` */
  isOptional(): boolean {
    "use inline";
    return this.chain() === Chain.Start;
  }

  /** The position of the `)`. `null` for `new C` and for a tagged template. */
  closeParen(): u32 | null {
    "use inline";
    const raw = this.raw();
    return raw !== null && raw.closePos < INCOMPLETE_TEMPLATE ? raw.closePos : null;
  }

  /** The template of a tagged template. */
  template(): Expr | null {
    "use inline";
    return Expr.some(this.file, templateIn(this.file.hir.taggedTemplates, this.id));
  }
}

/** A child between a JSX element's tags. */
export const enum JsxChildKind {
  Expr,
  /** Whitespace containing a line break. It's a `JSXText` in ESLint. */
  Whitespace,
}
export type JsxChild =
  { readonly kind: JsxChildKind.Expr; readonly value: Expr } | { readonly kind: JsxChildKind.Whitespace; readonly value: Span };

/** The `value` of ESLint's `JSXText`. `null` if it isn't text. */
export function jsxChildTextValue(self: JsxChild, file: File): Cow<Bytes, Pinned<Buf>> | null {
  if (self.kind === JsxChildKind.Expr) return self.value.jsxTextValue();
  const span = self.value;
  return { kind: CowKind.Borrowed, value: slice(file, span) };
}

/** See `Jsx.childrenWithWhitespace`. */
export class JsxChildren implements Value {
  constructor(
    /** The end of what's been returned so far. */
    public at: u32,
    /** The start of the closing tag. */
    readonly end: u32,
    readonly children: Inline<Pinned<Iter<Expr>>>,
    /** The child that follows the whitespace just returned. */
    public pending: Expr | null,
  ) {}

  copy(): JsxChildren {
    return new JsxChildren(this.at, this.end, this.children.copy(), this.pending);
  }

  next(this: Pinned<JsxChildren>): JsxChild | null {
    const child2 = this.pending;
    this.pending = null as Expr | null;
    if (child2 !== null) return { kind: JsxChildKind.Expr, value: child2 };
    const child = this.children.next(Expr);
    if (child === null) {
      const rest = Span.new(this.at, this.end);
      this.at = this.end;
      return !rest.isEmpty() ? { kind: JsxChildKind.Whitespace, value: rest } : null;
    }
    const span = child.jsxContainerSpan() ?? child.span();
    const before = Span.before(this.at, span);
    this.at = span.end;
    if (before.isEmpty()) return { kind: JsxChildKind.Expr, value: child };
    this.pending = child as Expr | null;
    return { kind: JsxChildKind.Whitespace, value: before };
  }
}

/** `<tag attrs>children</tag>`, `<tag attrs />`, `<>children</>` */
export class Jsx implements Value {
  constructor(
    readonly file: File,
    readonly id: JsxId,
    readonly expr: Expr,
  ) {}

  static new(file: File, id: JsxId, expr: Expr): Jsx {
    return new Jsx(file, id, expr);
  }

  raw(): SemaHirJsx | null {
    "use inline";
    const at = this.id;
    return at < this.file.hir.jsx.length ? this.file.hir.jsx[at] : null;
  }

  /**
   * The name in the opening tag: an `Ident`, a `Dot`, `This`, or a `String` for `a-b` and
   * `a:b`. `null` for a fragment.
   */
  tag(): Expr | null {
    "use inline";
    const raw = this.raw();
    if (raw === null) return null;
    return Expr.some(this.file, raw.tag);
  }

  /** The name in the closing tag. */
  closeTag(): Expr | null {
    "use inline";
    const raw = this.raw();
    if (raw === null) return null;
    return Expr.some(this.file, raw.closeTag);
  }

  isFragment(): boolean {
    return this.tag() === null;
  }

  isSelfClosing(): boolean {
    "use inline";
    const raw = this.raw();
    return raw !== null && raw.closePos === 0xffffffff;
  }

  /** `name="value"`, `name={value}`, `name`, `{...value}` */
  attrs(): List<Prop> {
    "use inline";
    const jsx = this.raw();
    if (jsx !== null) return List.run<Prop, PropId>(this.file, jsx.attrs);
    return List.empty(this.file);
  }

  /**
   * Text is a `String` (`Expr.isJsxText`). A child in braces has a [`Expr.jsxContainerSpan`]: `{}` is
   * `Missing`, `{...e}` is a `Spread`.
   *
   * Whitespace-only text containing a line break is insignificant and is skipped. See
   * `Jsx.childrenWithWhitespace`.
   */
  children(): List<Expr> {
    "use inline";
    const jsx = this.raw();
    if (jsx !== null) return List.ids<Expr, ExprId>(this.file, jsx.children);
    return List.empty(this.file);
  }

  /**
   * The children plus the whitespace between them that `Jsx.children` skips. Together they're ESLint's
   * `children`.
   */
  childrenWithWhitespace(): JsxChildren {
    const at = this.openingSpan().end;
    const closingSpan = this.closingSpan();
    return new JsxChildren(at, /* end */ closingSpan !== null ? closingSpan.start : at, this.children().iter(), /* pending */ null);
  }

  typeArgs(): List<TypeNode> {
    "use inline";
    const jsx = this.raw();
    if (jsx !== null) return List.ids<TypeNode, TypeNodeId>(this.file, jsx.typeArgs);
    return List.empty(this.file);
  }

  /** `<tag attrs>`, `<tag attrs />`, `<>` */
  openingSpan(): Span {
    const raw = this.raw();
    const end = raw !== null ? raw.openingEnd : 0;
    return Span.new(this.expr.span().start, end);
  }

  /** `</tag>`, `</>` */
  closingSpan(): Span | null {
    "use inline";
    const jsx = this.raw();
    if (jsx === null) return null;
    return jsx.closePos !== 0xffffffff ? Span.new(jsx.closePos, jsx.end) : null;
  }
}

/** `Expr.jsxTextValue` for the given `sourceText`. */
export function jsxTextValueOf(sourceText: Bytes, isEspree: boolean): Cow<Bytes, Pinned<Buf>> {
  if (!isEspree || !contains(sourceText, letters("\r\n"))) return unescape(sourceText, isEspree);
  const normalized = pinned(new Buf(sourceText.length));
  const iterator = split(sourceText, letters("\r\n"));
  let count = 0;
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const i = count++;
    if (i > 0) normalized.push(10);
    normalized.add(line);
  }
  const value = unescape(normalized.bytes(), isEspree);
  const buf: Pinned<Buf> = value.kind === CowKind.Borrowed ? Buf.of(value.value) : value.value;
  return { kind: CowKind.Owned, value: buf };
}

export class OfExprExpr {
  static hashOne(self: Expr): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(exprExpr: Expr, other: Expr): boolean {
    "use inline";
    return exprExpr.eq2(other);
  }
}
