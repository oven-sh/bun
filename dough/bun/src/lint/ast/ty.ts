"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, endsWithText, isText, startsWithText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { partitionPoint } from "../../../rust/vec.ts";
import { ch, floatOf, int, subarray, u64 } from "dough";
import {
  AstNodeTag as Tag,
  ExprExpr as Expr,
  Func,
  List,
  NodeKind,
  Packed,
  TypeParam,
  endOfTokenBefore,
  fileOf,
  hasSyntheticNodes,
  ident,
  identIfSome,
  isInJsdoc,
  locationLocate,
  name as astName,
  nameIfSome,
  nodeParent,
  rowForType,
  slice,
  templateTextEnd,
} from "../../ahead.ts";
import { u32Hash } from "../../common/answers.ts";
import type { Member, Prop } from "./decl.ts";
import { flowTokenSpanAt } from "./flow.ts";
import type { Hir } from "./index.ts";
import type { Ident, Name as AstNameName } from "./name.ts";
import type { Node } from "./walk.ts";
import type { File } from "../runner.ts";
import { Span as LintSpanSpan } from "../span.ts";
import { nextToken, skipTrivia, tokenLen } from "../tokens/index.ts";
import type { TsNode } from "../types/node.ts";
import type { Type } from "../types/ty.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { type SemaAtom, atomIsNone } from "../../sema/atom.ts";
import { Location, type Row, RowKind } from "../../sema/check/services/vocabulary.ts";
import {
  type IdList,
  ImportAttributesToken,
  JSDocTypeKind,
  type Keyword,
  type Mapped as HirMapped,
  type MappedId,
  type MappedModifier,
  type MemberId,
  type Name as SemaHirName,
  type NameId,
  type Span as HirSpan,
  type TupleElem as HirTupleElem,
  type TupleElemId,
  type TypeNode as HirTypeNode,
  type TypeNodeId,
  type TypeNodeKind,
  TypeNodeKindTag,
} from "../../sema/hir.ts";

export function getArgsOfTypeKind(typeKind: TypeKind): List<TypeNode> {
  switch (typeKind.kind) {
    case TypeKindTag.Heritage:
    case TypeKindTag.Ref:
    case TypeKindTag.Typeof:
    case TypeKindTag.Import:
      return typeKind.args;
    default:
      unreachable();
  }
}

export function getValueOfTypeKind(typeKind: TypeKind): TypeNode {
  switch (typeKind.kind) {
    case TypeKindTag.Array:
    case TypeKindTag.Keyof:
    case TypeKindTag.Readonly:
    case TypeKindTag.Unique:
      return typeKind.value;
    default:
      unreachable();
  }
}

export const enum TypeKindTag {
  /** Syntax the parser failed on. */
  Error,
  /** An element of `extends` or `implements` that isn't a name, which is an error: `extends f()<Args>`. */
  Heritage,
  Keyword,
  /** `A.B.C<Args>` */
  Ref,
  StringLit,
  NumberLit,
  BigIntLit,
  BoolLit,
  /** `` `a${T}b` `` */
  Template,
  /** `T[]` */
  Array,
  Tuple,
  Union,
  Intersection,
  /** `(a: A) => R`, `new (a: A) => R` */
  Fn,
  /** `{ a: A }` */
  Object,
  Cond,
  Infer,
  Mapped,
  /** `obj[index]` */
  IndexedAccess,
  Keyof,
  Readonly,
  UniqueSymbol,
  /** `unique T` where `T` isn't the keyword `symbol`, which is an error. */
  Unique,
  /** `typeof a.b.c<Args>`. `expr` is the name as an expression. */
  Typeof,
  /** `import("spec").A.B<Args>`, `typeof import("spec")` */
  Import,
  /** `x is T`, `asserts x`, `asserts x is T`, `this is T` */
  Predicate,
}
export type TypeKind =
  | { readonly kind: TypeKindTag.Error }
  | { readonly kind: TypeKindTag.Heritage; readonly expr: Expr; readonly args: List<TypeNode> }
  | { readonly kind: TypeKindTag.Keyword; readonly value: Keyword }
  | { readonly kind: TypeKindTag.Ref; readonly name: EntityName; readonly args: List<TypeNode> }
  | { readonly kind: TypeKindTag.StringLit; readonly value: AstNameName }
  | { readonly kind: TypeKindTag.NumberLit; readonly value: number }
  | { readonly kind: TypeKindTag.BigIntLit; readonly text: AstNameName; readonly negative: boolean }
  | { readonly kind: TypeKindTag.BoolLit; readonly value: boolean }
  | { readonly kind: TypeKindTag.Template; readonly value: List<TypeNode> }
  | { readonly kind: TypeKindTag.Array; readonly value: TypeNode }
  | { readonly kind: TypeKindTag.Tuple; readonly value: List<TupleElem> }
  | { readonly kind: TypeKindTag.Union; readonly value: List<TypeNode> }
  | { readonly kind: TypeKindTag.Intersection; readonly value: List<TypeNode> }
  | { readonly kind: TypeKindTag.Fn; readonly value: Func }
  | { readonly kind: TypeKindTag.Object; readonly value: List<Member> }
  | {
      readonly kind: TypeKindTag.Cond;
      readonly check_: TypeNode;
      readonly extends_: TypeNode;
      readonly yes: TypeNode;
      readonly no: TypeNode;
    }
  | { readonly kind: TypeKindTag.Infer; readonly value: TypeParam }
  | { readonly kind: TypeKindTag.Mapped; readonly value: Mapped }
  | { readonly kind: TypeKindTag.IndexedAccess; readonly obj: TypeNode; readonly index: TypeNode }
  | { readonly kind: TypeKindTag.Keyof; readonly value: TypeNode }
  | { readonly kind: TypeKindTag.Readonly; readonly value: TypeNode }
  | { readonly kind: TypeKindTag.UniqueSymbol }
  | { readonly kind: TypeKindTag.Unique; readonly value: TypeNode }
  | { readonly kind: TypeKindTag.Typeof; readonly expr: Expr; readonly args: List<TypeNode> }
  | {
      readonly kind: TypeKindTag.Import;
      readonly spec: AstNameName | null;
      readonly name: EntityName;
      readonly args: List<TypeNode>;
      readonly isTypeof: boolean;
    }
  | { readonly kind: TypeKindTag.Predicate; readonly param: AstNameName; readonly ty: TypeNode | null; readonly asserts: boolean };

/** The kind of a type without its payload. Rules listen for tags. */
export const enum TypeTag {
  Error,
  Heritage,
  Keyword,
  Ref,
  StringLit,
  NumberLit,
  BigIntLit,
  BoolLit,
  Template,
  Array,
  Tuple,
  Union,
  Intersection,
  Fn,
  Object,
  Cond,
  Infer,
  Mapped,
  IndexedAccess,
  Keyof,
  Readonly,
  UniqueSymbol,
  Unique,
  JSDoc,
  Typeof,
  Import,
  Predicate,
}

export const TYPE_TAG_COUNT: usize = 27;

export const TYPE_TAG_ALL: Lasting<TypeTag[]> = [
  TypeTag.Error,
  TypeTag.Heritage,
  TypeTag.Keyword,
  TypeTag.Ref,
  TypeTag.StringLit,
  TypeTag.NumberLit,
  TypeTag.BigIntLit,
  TypeTag.BoolLit,
  TypeTag.Template,
  TypeTag.Array,
  TypeTag.Tuple,
  TypeTag.Union,
  TypeTag.Intersection,
  TypeTag.Fn,
  TypeTag.Object,
  TypeTag.Cond,
  TypeTag.Infer,
  TypeTag.Mapped,
  TypeTag.IndexedAccess,
  TypeTag.Keyof,
  TypeTag.Readonly,
  TypeTag.UniqueSymbol,
  TypeTag.Unique,
  TypeTag.JSDoc,
  TypeTag.Typeof,
  TypeTag.Import,
  TypeTag.Predicate,
];

export function typeTagOf(kind: TypeNodeKind): TypeTag {
  return kind.kind as int;
}

/** `` `text${T}text` `` in a type. */
export class TypeTemplate implements Value {
  constructor(
    readonly ty: TypeNode,
    readonly types: IdList<TypeNodeId>,
    readonly texts: IdList<SemaAtom>,
  ) {}

  /** The substitutions. */
  getTypes(): List<TypeNode> {
    "use inline";
    return List.ids<TypeNode, TypeNodeId>(this.ty.file, this.types);
  }

  /** The number of text pieces, which is one more than the number of substitutions. */
  quasiCount(): usize {
    return this.types.len + 1;
  }

  /** The cooked value of text piece `i`. */
  cooked(i: usize): AstNameName | null {
    const file = this.ty.file;
    if (i >= this.texts.len) return null;
    const at = this.texts.start + i;
    if (at >= file.hir.ids.length) return null;
    return nameIfSome(file, file.hir.ids[at]);
  }

  /** Text piece `i` with its delimiters: `` `a${ ``, `}b${`, `` }c` ``. */
  quasiSpan(i: usize): LintSpanSpan {
    const text = this.ty.file.hir.text;
    const whole = this.ty.span();
    const before = i >= 1 ? this.getTypes().get(i - 1, TypeNode) : null;
    const start = before !== null ? skipTrivia(text, before.outerSpan().end) : whole.start;
    const end = i < this.types.len ? templateTextEnd(text, (start + 1) >>> 0) : whole.end;
    return LintSpanSpan.new(start, end);
  }

  /** The source text of piece `i`, without its delimiters. */
  raw(i: usize): Bytes {
    const isLast = i + 1 === this.quasiCount();
    const span = this.quasiSpan(i).shrink(1, isLast ? 1 : 2);
    return slice(this.ty.file, span);
  }
}

/** From the `<` before `start` to the `>` after `end`, allowing a trailing `,` before the `>`. */
export function angleBrackets(file: File, start: u32, end: u32): LintSpanSpan {
  const text = file.hir.text;
  let close: u32 = skipTrivia(text, end);
  if (close < text.length && text[close] === ch(",")) close = skipTrivia(text, (close + 1) >>> 0);
  return LintSpanSpan.new(Math.max(endOfTokenBefore(file, start) - 1, 0), (close + 1) >>> 0);
}

/**
 * `with { type: "json" }` after the module specifier of an import or export, or the `with: { .. }` in the second
 * argument of an import type.
 */
export class ImportAttributes implements Value {
  constructor(
    readonly keyword: u32,
    readonly object: Expr,
  ) {}

  /** The first clause whose keyword is in `span`. Clauses nested in its values come after it. */
  static within(file: File, span: LintSpanSpan): ImportAttributes | null {
    const index = ImportAttributes.indexWithin(file.hir, span);
    if (index === null) return null;
    if (index >= file.hir.importAttributes.length) return null;
    const [keyword, object] = file.hir.importAttributes[index];
    return new ImportAttributes(keyword, Expr.new(file, object));
  }

  /** The index in `Hir.importAttributes` of the clause that `within` returns. */
  static indexWithin(hir: Pinned<Hir>, span: LintSpanSpan): usize | null {
    const all = hir.importAttributes;
    const first = partitionPoint(all, 0, all.length, it => it[0] < span.start);
    return first < all.length && all[first][0] < span.end ? first : null;
  }

  /**
   * The span to search for the keyword of the import type `ty`, if it has options. The span starts after an argument
   * that isn't a string, since that argument can have its own options. Returning `null` for a type without options
   * keeps it from finding the options of its type arguments.
   */
  static searchSpanOfType(hir: Pinned<Hir>, ty: HirTypeNode): LintSpanSpan | null {
    const kind = ty.kind;
    if (kind.kind !== TypeNodeKindTag.Import) return null;
    const { spec, args } = kind;
    if (kind.attributes === ImportAttributesToken.None) return null;
    // The parser stores a non-string argument in `args`.
    const none = atomIsNone(spec);
    let argument: u32 | null;
    if (none) {
      const [from, to]: [usize, usize] = args.range();
      argument = from <= to && to <= hir.ids.length ? (to - from > 0 ? hir.ids[from] : null) : null;
    } else {
      argument = null;
    }
    const argument2 = argument !== null ? (argument < hir.types.length ? hir.types[argument] : null) : null;
    return LintSpanSpan.new(argument2 !== null ? argument2.end : ty.pos, ty.end);
  }

  /** `with`, or the deprecated `assert`. */
  keywordSpan(): LintSpanSpan {
    const rest = this.keyword <= this.object.file.hir.text.length ? cut(this.object.file.hir.text, this.keyword) : NOTHING;
    return LintSpanSpan.new(this.keyword, (this.keyword + (tokenLen(rest) >>> 0)) >>> 0);
  }

  /** The `{ .. }`. */
  bracesSpan(): LintSpanSpan {
    return this.object.span();
  }

  /** In an import type: the second argument, `{ with: { .. } }`. */
  optionsSpan(): LintSpanSpan {
    const text = this.object.file.hir.text;
    let close: u32 = skipTrivia(text, this.object.span().end);
    if (close < text.length && text[close] === ch(",")) close = skipTrivia(text, (close + 1) >>> 0);
    return LintSpanSpan.new(Math.max(endOfTokenBefore(this.object.file, this.keyword) - 1, 0), (close + 1) >>> 0);
  }

  /** `key: "value"`. The key is a name or a string. */
  entries(): List<Prop> {
    return this.object.asObject() ?? List.empty(this.object.file);
  }
}

/** `A`, `A.B.C`: a name in a type, which isn't an expression. */
export class EntityName implements Value {
  constructor(
    readonly file: File,
    readonly names: HirSpan<NameId>,
  ) {}

  static new(file: File, names: HirSpan<NameId>): EntityName {
    return new EntityName(file, names);
  }

  /** The name at index `i`, counting from the left. */
  get(i: usize): Ident | null {
    let name: SemaHirName | null | undefined;
    if (i < this.names.len) {
      const at = this.names.start + i;
      name = at < this.file.hir.names.length ? this.file.hir.names[at] : null;
    } else {
      name = undefined;
    }
    if (name === undefined) return null;
    if (name === null) return null;
    return ident(this.file, name.text, name.pos());
  }

  len(): usize {
    return this.names.len;
  }

  isEmpty(): boolean {
    return this.names.isEmpty();
  }

  /** The `A` of `A.B.C`, which is the part that's looked up in the scope. */
  first(): Ident | null {
    const file = this.file;
    const [from2, to]: [usize, usize] = this.names.range();
    const names: Lasting<SemaHirName[]> = from2 <= to && to <= file.hir.names.length ? subarray(file.hir.names, from2, to) : [];
    let found: Ident | null = null;
    for (const name of names) {
      found = ident(file, name.text, name.pos());
      break;
    }
    return found;
  }

  last(): Ident | null {
    const file = this.file;
    const [from2, to]: [usize, usize] = this.names.range();
    const names: Lasting<SemaHirName[]> = from2 <= to && to <= file.hir.names.length ? subarray(file.hir.names, from2, to) : [];
    let found: Ident | null = null;
    for (let i = names.length - 1; i >= 0; i--) {
      const name = names[i];
      found = ident(file, name.text, name.pos());
      break;
    }
    return found;
  }

  /** The name, if there are no dots. */
  asIdent(): Ident | null {
    "use inline";
    const ident = this.len() === 1 ? this.first() : undefined;
    return ident !== undefined ? ident : null;
  }

  /** True if it's the single name `name`. */
  is(name: string): boolean {
    "use inline";
    return this.asIdent()?.name.is(name) === true;
  }

  span(): LintSpanSpan {
    const first = this.first();
    const last = this.last();
    if (first !== null && last !== null) return first.span().to(last.span());
    return LintSpanSpan.default();
  }
}

/** `{ readonly [K in C as N]?: T }` */
export class Mapped implements Value {
  constructor(
    readonly file: File,
    readonly id: MappedId,
  ) {}

  raw(): HirMapped {
    return this.file.hir.mapped[this.id];
  }

  /** The `K in C`. `C` is its constraint. */
  param(): TypeParam {
    return TypeParam.new(this.file, this.raw().param);
  }

  /** The `N`. */
  nameType(): TypeNode | null {
    return TypeNode.some(this.file, this.raw().nameTy);
  }

  /** The `T`. */
  ty(): TypeNode | null {
    return TypeNode.some(this.file, this.raw().ty);
  }

  readonly(): MappedModifier {
    return this.raw().readonly;
  }

  optional(): MappedModifier {
    return this.raw().optional;
  }

  /** `+readonly`, as opposed to `readonly`. */
  isReadonlyWithPlus(): boolean {
    return this.raw().isReadonlyWithPlus;
  }

  /** `+?`, as opposed to `?`. */
  isOptionalWithPlus(): boolean {
    return this.raw().isOptionalWithPlus;
  }
}

/** `T`, `T?`, `...T`, `name: T`, `name?: T`, `...name: T` in a tuple type. */
export class TupleElem implements Value {
  constructor(
    readonly file: File,
    readonly id: TupleElemId,
  ) {}

  spannedSpan(): LintSpanSpan {
    return this.span();
  }

  row(): Row {
    "use inline";
    const row = (it: TupleElem): Row => ({ kind: RowKind.TupleElem, value: it.id });
    return row(this);
  }

  /** The `+`, `-`, `readonly` or `writeonly` of `[+a: T]`, and the `a`. */
  flowVarianceAndLabel(): [LintSpanSpan | null, Ident | null] {
    const raw = this.tryRaw();
    if (raw === null) return [null, null];
    if (atomIsNone(raw.name)) return [null, null];
    const text = this.file.hir.text;
    const first = flowTokenSpanAt(this.file, raw.start);
    // A `?` or `:` follows the label.
    const after = slice(this.file, nextToken(text, first.end));
    if (raw.hasDots || isText(after, ":") || isText(after, "?")) {
      const start = raw.hasDots ? nextToken(text, first.end).start : first.start;
      return [null, ident(this.file, raw.name, start)];
    }
    return [first, ident(this.file, raw.name, nextToken(text, first.end).start)];
  }

  /** The `T`. `null` for the `...` that ends an inexact tuple. */
  flowType(): TypeNode | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    return TypeNode.some(this.file, raw.written);
  }

  raw(): HirTupleElem {
    return this.file.hir.tupleElems[this.id];
  }

  /** The `T`. */
  ty(): TypeNode {
    return TypeNode.new(this.file, this.raw().written);
  }

  getName(): Ident | null {
    const raw = this.raw();
    const start = raw.hasDots ? skipTrivia(this.file.hir.text, (raw.start + 3) >>> 0) : raw.start;
    return identIfSome(this.file, raw.name, start);
  }

  isOptional(): boolean {
    return this.raw().optional;
  }

  isRest(): boolean {
    return this.raw().hasDots;
  }

  span(): LintSpanSpan {
    "use inline";
    return LintSpanSpan.new(this.raw().start, this.raw().end);
  }

  /** The tuple type. */
  parent(): Node {
    "use inline";
    return nodeParent({ kind: NodeKind.TupleElem, value: this });
  }

  static new(file: File, id: TupleElemId): TupleElem {
    return new TupleElem(file, id);
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq(other: TupleElem): boolean {
    return this.id === other.id;
  }

  static fromRaw(file: File, id: u32): TupleElem {
    return TupleElem.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.tupleElems.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: TupleElemId): TupleElem | null {
    "use inline";
    return id < file.hir.tupleElems.length ? TupleElem.new(file, id) : null;
  }

  tryRaw(): HirTupleElem | null {
    "use inline";
    const at = this.id;
    return at < this.file.hir.tupleElems.length ? this.file.hir.tupleElems[at] : null;
  }
}

/** A type in the source, excluding any parentheses around it. */
export class TypeNode implements Value {
  constructor(
    readonly file: File,
    readonly id: TypeNodeId,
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

  /** The `T` of `?T`. */
  flowNullableOperand(): TypeNode | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === TypeNodeKindTag.JSDoc && kind.what === JSDocTypeKind.Nullable && !kind.isPostfix) {
      const ty = kind.ty;
      return TypeNode.some(this.file, ty);
    }
    return null;
  }

  spannedSpan(): LintSpanSpan {
    return this.span();
  }

  packedNode(): Packed | null {
    return new Packed(Tag.Type, this.id);
  }

  /** The `T` of `renders T`. */
  flowTypeOperatorOperand(): TypeNode | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === TypeNodeKindTag.Unique) {
      const ty = kind.value;
      return TypeNode.some(this.file, ty);
    }
    return null;
  }

  /** The first token of the type. */
  firstToken(): Bytes {
    return slice(this.file, flowTokenSpanAt(this.file, this.span().start));
  }

  /** `{| |}` */
  isFlowExactObject(): boolean {
    return startsWithText(this.text(), "{|");
  }

  /** `obj?.[index]`, for an `IndexedAccess` of `obj`. */
  hasFlowOptionalToken(obj: TypeNode): boolean {
    return isText(slice(this.file, nextToken(this.file.hir.text, obj.outerSpan().end)), "?.");
  }

  row(): Row {
    "use inline";
    const row = (it: TypeNode): Row => ({ kind: RowKind.Type, value: it.id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: TypeNode): File => it.file;
    return file(this);
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  /** `null` if the HIR leaves `id` empty, or if the type comes from a JSDoc comment. */
  static inSource(file: File, id: TypeNodeId): TypeNode | null {
    "use inline";
    const some = TypeNode.some(file, id);
    return some !== null && !some.isSynthetic() ? some : null;
  }

  locateForType(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(rowForType(this)), file);
  }

  kind(): TypeKind {
    const raw = this.tryRaw();
    if (raw === null) return { kind: TypeKindTag.Error };
    if (raw !== null && this.file.hidesCasts) return this.kindWithoutCasts(raw);
    if (raw === null) unreachable();
    return this.kindOf(raw, false);
  }

  kindWithoutCasts(raw: HirTypeNode): TypeKind {
    "use noinline";
    return this.kindOf(raw, true);
  }

  /** See `Expr.kindOf`. */
  kindOf<HIDES_CASTS extends Exact<boolean>>(raw: HirTypeNode, hidesCasts: HIDES_CASTS): TypeKind {
    "use inline";
    const file = this.file;
    const kind = raw.kind;
    switch (kind.kind) {
      case TypeNodeKindTag.Error:
      case TypeNodeKindTag.JSDoc:
        return { kind: TypeKindTag.Error };
      case TypeNodeKindTag.Heritage: {
        const { expr, args } = kind;
        return {
          kind: TypeKindTag.Heritage,
          expr: hidesCasts ? Expr.new(file, expr) : new Expr(file, expr),
          args: List.ids<TypeNode, TypeNodeId>(file, args),
        };
      }
      case TypeNodeKindTag.Keyword: {
        const keyword = kind.value;
        return { kind: TypeKindTag.Keyword, value: keyword };
      }
      case TypeNodeKindTag.Ref: {
        const { name, args } = kind;
        return { kind: TypeKindTag.Ref, name: new EntityName(file, name), args: List.ids<TypeNode, TypeNodeId>(file, args) };
      }
      case TypeNodeKindTag.StringLit: {
        const text = kind.value;
        return { kind: TypeKindTag.StringLit, value: astName(file, text) };
      }
      case TypeNodeKindTag.NumberLit: {
        const at = kind.value;
        return { kind: TypeKindTag.NumberLit, value: at < file.hir.numbers.length ? file.hir.numbers[at] : floatOf(0x7ff8000000000000n) };
      }
      case TypeNodeKindTag.BigIntLit: {
        const { text, negative } = kind;
        return { kind: TypeKindTag.BigIntLit, text: astName(file, text), negative };
      }
      case TypeNodeKindTag.BoolLit:
        return { kind: TypeKindTag.BoolLit, value: kind.value };
      case TypeNodeKindTag.Template:
        return { kind: TypeKindTag.Template, value: List.ids<TypeNode, TypeNodeId>(file, kind.types) };
      case TypeNodeKindTag.Array: {
        const element = kind.value;
        return { kind: TypeKindTag.Array, value: TypeNode.new(file, element) };
      }
      case TypeNodeKindTag.Tuple: {
        const elements = kind.value;
        return { kind: TypeKindTag.Tuple, value: List.run<TupleElem, TupleElemId>(file, elements) };
      }
      case TypeNodeKindTag.Union: {
        const types = kind.value;
        return { kind: TypeKindTag.Union, value: List.ids<TypeNode, TypeNodeId>(file, types) };
      }
      case TypeNodeKindTag.Intersection: {
        const types = kind.value;
        return { kind: TypeKindTag.Intersection, value: List.ids<TypeNode, TypeNodeId>(file, types) };
      }
      case TypeNodeKindTag.Fn:
        return { kind: TypeKindTag.Fn, value: Func.new(file, kind.value) };
      case TypeNodeKindTag.Object: {
        const members = kind.value;
        return { kind: TypeKindTag.Object, value: List.run<Member, MemberId>(file, members) };
      }
      case TypeNodeKindTag.Cond: {
        const { check_, extends_, yes, no } = kind;
        return {
          kind: TypeKindTag.Cond,
          check_: TypeNode.new(file, check_),
          extends_: TypeNode.new(file, extends_),
          yes: TypeNode.new(file, yes),
          no: TypeNode.new(file, no),
        };
      }
      case TypeNodeKindTag.Infer: {
        const param = kind.value;
        return { kind: TypeKindTag.Infer, value: TypeParam.new(file, param) };
      }
      case TypeNodeKindTag.Mapped:
        return { kind: TypeKindTag.Mapped, value: new Mapped(file, kind.value) };
      case TypeNodeKindTag.IndexedAccess: {
        const { obj, index } = kind;
        return { kind: TypeKindTag.IndexedAccess, obj: TypeNode.new(file, obj), index: TypeNode.new(file, index) };
      }
      case TypeNodeKindTag.Keyof: {
        const operand = kind.value;
        return { kind: TypeKindTag.Keyof, value: TypeNode.new(file, operand) };
      }
      case TypeNodeKindTag.Readonly: {
        const operand = kind.value;
        return { kind: TypeKindTag.Readonly, value: TypeNode.new(file, operand) };
      }
      case TypeNodeKindTag.UniqueSymbol:
        return { kind: TypeKindTag.UniqueSymbol };
      case TypeNodeKindTag.Unique: {
        const operand = kind.value;
        return { kind: TypeKindTag.Unique, value: TypeNode.new(file, operand) };
      }
      case TypeNodeKindTag.Typeof: {
        const { args, expr } = kind;
        return {
          kind: TypeKindTag.Typeof,
          expr: hidesCasts ? Expr.new(file, expr) : new Expr(file, expr),
          args: List.ids<TypeNode, TypeNodeId>(file, args),
        };
      }
      case TypeNodeKindTag.Import: {
        const { spec, name, args, isTypeof: isTypeof2 } = kind;
        return {
          kind: TypeKindTag.Import,
          spec: nameIfSome(file, spec),
          name: new EntityName(file, name),
          args: List.ids<TypeNode, TypeNodeId>(file, args),
          isTypeof: isTypeof2,
        };
      }
      case TypeNodeKindTag.Predicate: {
        const { param, ty, asserts } = kind;
        return { kind: TypeKindTag.Predicate, param: astName(file, param), ty: TypeNode.some(file, ty), asserts };
      }
    }
  }

  /** `services.getTypeAtLocation(node)` */
  typeAtLocation(): Type {
    return this.locateForType(fileOf(this)).getTypeAtLocation();
  }

  /** `services.esTreeNodeToTSNodeMap.get(node)` */
  tsNode(): TsNode {
    return this.locate(fileOf(this));
  }

  tag(): TypeTag {
    "use inline";
    const raw = this.tryRaw();
    return raw !== null ? typeTagOf(raw.kind) : TypeTag.Error;
  }

  /** Excludes the parentheses around it. */
  span(): LintSpanSpan {
    "use inline";
    const raw = this.tryRaw();
    return raw !== null ? LintSpanSpan.new(raw.pos, raw.end) : LintSpanSpan.default();
  }

  /**
   * Includes all the parentheses around it. The HIR doesn't record them, so they're found by scanning the text next
   * to the type.
   */
  outerSpan(): LintSpanSpan {
    const text = this.file.hir.text;
    let span = this.span();
    for (;;) {
      const before = endOfTokenBefore(this.file, span.start);
      if (before === 0) return span;
      const at = before - 1;
      if (!(at < text.length && text[at] === ch("("))) return span;
      const after = skipTrivia(text, span.end);
      if (!(after < text.length && text[after] === ch(")"))) return span;
      span = LintSpanSpan.new((before - 1) >>> 0, (after + 1) >>> 0);
    }
  }

  isParenthesized(): boolean {
    "use inline";
    return !this.outerSpan().equals(this.span());
  }

  /**
   * The range of ESLint's `TSTypeAnnotation` around it, if it's a return type or the type of a variable, parameter
   * or property. It runs from the `:`, or the `=>` of a function type, to the end of the type and its parentheses.
   */
  annotationSpan(): LintSpanSpan {
    const text = this.file.hir.text;
    const outer = this.outerSpan();
    const before = endOfTokenBefore(this.file, outer.start);
    const isArrow = before <= text.length && endsWithText(cut(text, 0, before), "=>");
    return LintSpanSpan.new(Math.max(before - (isArrow ? 2 : 1), 0), outer.end);
  }

  /** `services.getTypeAtLocation(node)`, `checker.getTypeFromTypeNode(node)`: the type it denotes. */
  ty(): Type {
    return this.typeAtLocation();
  }

  parent(): Node {
    "use inline";
    return nodeParent({ kind: NodeKind.Type, value: this });
  }

  isKeyword(keyword: Keyword): boolean {
    "use inline";
    return this.asKeyword() === keyword;
  }

  asKeyword(): Keyword | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === TypeNodeKindTag.Keyword) return kind.value;
    return null;
  }

  /** The `name` and `args` of a `Ref`. */
  asRef(): [EntityName, List<TypeNode>] | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === TypeNodeKindTag.Ref) {
      const { name, args } = kind;
      return [new EntityName(this.file, name), List.ids<TypeNode, TypeNodeId>(this.file, args)];
    }
    return null;
  }

  /** The pieces of a `Template`. */
  asTemplate(): TypeTemplate | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === TypeNodeKindTag.Template) return new TypeTemplate(this, kind.types, kind.texts);
    return null;
  }

  /** The `x` of the `Predicate` `x is T` or `asserts x`, with its position. It can be `this`. */
  predicateParam(): Ident | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind !== TypeNodeKindTag.Predicate) return null;
    const { param, asserts } = kind;
    const start = this.span().start;
    const at = asserts ? skipTrivia(this.file.hir.text, (start + ("asserts".length >>> 0)) >>> 0) : start;
    return ident(this.file, param, at);
  }

  /** The `symbol` of `unique symbol`. */
  uniqueSymbolKeywordSpan(): LintSpanSpan | null {
    const end = this.span().end;
    return this.tag() === TypeTag.UniqueSymbol ? LintSpanSpan.new(Math.max(end - 6, 0), end) : null;
  }

  /**
   * For an `Import`: starts at the `import`, skipping any `typeof` before it. In ESLint, `typeof import("m")` is a
   * `TSTypeQuery` of a `TSImportType` with this range.
   */
  importSpan(): LintSpanSpan | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind !== TypeNodeKindTag.Import) return null;
    const isTypeof2 = kind.isTypeof;
    const whole = this.span();
    return isTypeof2 ? LintSpanSpan.new(skipTrivia(this.file.hir.text, (whole.start + ("typeof".length >>> 0)) >>> 0), whole.end) : whole;
  }

  /** For an `Import`: the module specifier with its quotes. */
  importSourceSpan(): LintSpanSpan | null {
    const text = this.file.hir.text;
    const importSpan = this.importSpan();
    if (importSpan === null) return null;
    const open = skipTrivia(text, (importSpan.start + ("import".length >>> 0)) >>> 0);
    const start = skipTrivia(text, (open + 1) >>> 0);
    const rest = start <= text.length ? cut(text, start) : NOTHING;
    return LintSpanSpan.new(start, (start + (tokenLen(rest) >>> 0)) >>> 0);
  }

  /** For an `Import`: the `with: { .. }` of `import("m", { with: { .. } })`. */
  importAttributes(): ImportAttributes | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const options = ImportAttributes.searchSpanOfType(this.file.hir, raw);
    if (options === null) return null;
    return ImportAttributes.within(this.file, options);
  }

  static new(file: File, id: TypeNodeId): TypeNode {
    return new TypeNode(file, id);
  }

  /** The node's source text. */
  text(): Bytes {
    return slice(this.file, this.span());
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq(other: TypeNode): boolean {
    return this.id === other.id;
  }

  hash2(state: Pinned<FxHasher>): void {
    u32Hash(this.id, state);
  }

  static fromRaw(file: File, id: u32): TypeNode {
    return TypeNode.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.types.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: TypeNodeId): TypeNode | null {
    "use inline";
    return id < file.hir.types.length ? TypeNode.new(file, id) : null;
  }

  tryRaw(): HirTypeNode | null {
    "use inline";
    const at = this.id;
    return at < this.file.hir.types.length ? this.file.hir.types[at] : null;
  }
}

export class OfTyTypeNode {
  static hashOne(self: TypeNode): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(tyTypeNode: TypeNode, other: TypeNode): boolean {
    "use inline";
    return tyTypeNode.eq(other);
  }
}
