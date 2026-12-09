"use on demand";
"use among threads";
import { Buf, trimAsciiEnd, trimAsciiStart } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, startsWithText } from "../../rust/bytes.ts";
import { unreachable, wrappingSub } from "../../rust/core.ts";
import { maxI64, minI64, usizeOf } from "../../rust/integers.ts";
import { Vec, isSameList, partitionPoint, pinned, reversePart, roomy, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, i64, letters, subarray, wrapI64, wrapU64 } from "dough";
import { indexOf, indexOfAny } from "../bun-core/string/immutable.ts";
import { elementLengthUtf8IntoUtf16 } from "../bun-core/string/immutable/unicode.ts";
import { crlfAsLf, trimJsWhitespace } from "../bun-core/string/immutable/whitespace.ts";
import { wtf8OffsetOfUtf16Index, wtf8ToUtf16 } from "../bun-core/string/immutable/wtf8-text.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { formatWith as buildersFormatWith, ifGroupBreaks } from "./ir/builders.ts";
import { CursorMark } from "./ir/element.ts";
import { FormatElementKind, type IrFormatterFormatter } from "./ir/formatter.ts";
import { type Scratch, formatWithMarks } from "./ir/run.ts";
import { isTypeCastText } from "./js/comments.ts";
import { formatFile } from "./js/index.ts";
import { shouldFlatten } from "./js/print/binary-like-expression.ts";
import { withoutLoneOperator } from "./js/utils/typescript.ts";
import { type FormatOptions, lineEndingAsBytes, lineEndingResolve } from "./options.ts";
import {
  type Class,
  type Enum,
  EnumMember,
  ExportSpec,
  FnBodyKind,
  type Func,
  ImportEqualsTargetKind,
  ImportSpec,
  type Interface,
  type Key,
  KeyKindTag,
  Member,
  Modifier,
  type Module,
  Param,
  Prop,
  TypeParam,
  jsxNamespaceAndName,
} from "../lint/ast/decl.ts";
import { type Call, Expr, ExprKindTag, type Jsx, JsxChildKind } from "../lint/ast/expr.ts";
import { type Iter, type List, body } from "../lint/ast/index.ts";
import type { Ident } from "../lint/ast/name.ts";
import { type Pat, PatElem, PatKindTag, PatProp } from "../lint/ast/pat.ts";
import { Case, Stmt, StmtKindTag, VarDecl } from "../lint/ast/stmt.ts";
import { type EntityName, type ImportAttributes, TupleElem, TypeKindTag, TypeNode, type TypeTemplate } from "../lint/ast/ty.ts";
import type { File } from "../lint/runner.ts";
import { Span } from "../lint/span.ts";
import { skipTrivia, skipTriviaBack } from "../lint/tokens/index.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { BinOp, type ExprId, MemberKind, PropKind } from "../sema/hir.ts";

/** The part of the text that contains the cursor. */
export const enum RegionKind {
  /** A node without children. */
  Node,
  /** The gap between two nodes. `null` means the start or the end of the text. */
  Between,
}
export type Region =
  | { readonly kind: RegionKind.Node; readonly value: Span }
  | { readonly kind: RegionKind.Between; readonly before: Span | null; readonly after: Span | null };

/** An ESTree node: its `locStart` and `locEnd` in Prettier, and what's needed to list its children. */
class Item implements Value {
  constructor(
    readonly span: Span,
    readonly kind: CursorKind,
  ) {}
}

const enum CursorKindKind {
  Leaf,
  /**
   * A leaf that Prettier doesn't print, so it never records where the leaf ends up: the second name of
   * `import { a }`.
   */
  UnmarkedLeaf,
  /** Text in the JSX element that starts at this offset. */
  JsxText,
  /** The name of a property or a member, which is a leaf. */
  Name,
  /** Its only child is a leaf. */
  LeafIn,
  /** Its children are two leaves. */
  Leaves,
  Program,
  Expr,
  /** Without the `ChainExpression` around it. */
  ChainElement,
  /** The n-th `ParenthesizedExpression` around the expression, counting from the outermost, which is 1. */
  Parenthesized,
  /** The `LogicalExpression` made of the left side and the first n operands of the right side. */
  Logical,
  /**
   * The left side of a binary expression that's printed as one flat list of operands together with it. Prettier
   * doesn't print it as a separate node, so it never records where it ends up.
   */
  FlattenedOperand,
  /** `x!!`: the `TSNonNullExpression` that contains n others. */
  NonNull,
  /** Includes its `export`. */
  Stmt,
  /** Excludes its `export`. */
  Declaration,
  Statements,
  CatchClause,
  Case,
  VarDecl,
  /** The flag is `hasName`. It's false for a method, whose name is the key. */
  Func,
  ClassBody,
  Member,
  Prop,
  ImportAttribute,
  Decorator,
  /** `TSParameterProperty` */
  ParameterProperty,
  /** `AssignmentPattern` or `RestElement` of a parameter. */
  ParameterPattern,
  /** A pattern. In ESTree its type annotation is part of it, and so are the decorators of the given parameter. */
  Binding,
  /** `AssignmentPattern` */
  PatternWithDefault,
  /** `RestElement` */
  RestPattern,
  PatProp,
  Type,
  TypeAnnotation,
  TypeParams,
  TypeArgs,
  TypeParam,
  /** `TSImportType`, without the `typeof` before it. */
  ImportType,
  TupleElem,
  /** `TSNamedTupleMember`, without the `...` before it. */
  NamedTupleMember,
  /** The first n names of `A.B.C`. */
  EntityName,
  /** The first n names of `namespace A.B.C`. */
  ModuleName,
  InterfaceBody,
  EnumBody,
  EnumMember,
  JsxOpening,
  JsxClosing,
  JsxContainer,
}
type CursorKind =
  | { readonly kind: CursorKindKind.Leaf }
  | { readonly kind: CursorKindKind.UnmarkedLeaf }
  | { readonly kind: CursorKindKind.JsxText; readonly value: u32 }
  | { readonly kind: CursorKindKind.Name }
  | { readonly kind: CursorKindKind.LeafIn; readonly value: Span }
  | { readonly kind: CursorKindKind.Leaves; readonly first: Span; readonly second: Span }
  | { readonly kind: CursorKindKind.Program }
  | { readonly kind: CursorKindKind.Expr; readonly value: Expr }
  | { readonly kind: CursorKindKind.ChainElement; readonly value: Expr }
  | { readonly kind: CursorKindKind.Parenthesized; readonly first: Expr; readonly second: usize }
  | { readonly kind: CursorKindKind.Logical; readonly first: Expr; readonly second: usize }
  | { readonly kind: CursorKindKind.FlattenedOperand; readonly value: Expr }
  | { readonly kind: CursorKindKind.NonNull; readonly first: Expr; readonly second: usize }
  | { readonly kind: CursorKindKind.Stmt; readonly value: Stmt }
  | { readonly kind: CursorKindKind.Declaration; readonly value: Stmt }
  | { readonly kind: CursorKindKind.Statements; readonly value: List<Stmt> }
  | { readonly kind: CursorKindKind.CatchClause; readonly value: Stmt }
  | { readonly kind: CursorKindKind.Case; readonly value: Case }
  | { readonly kind: CursorKindKind.VarDecl; readonly value: VarDecl }
  | { readonly kind: CursorKindKind.Func; readonly first: Func; readonly second: boolean }
  | { readonly kind: CursorKindKind.ClassBody; readonly value: Class }
  | { readonly kind: CursorKindKind.Member; readonly value: Member }
  | { readonly kind: CursorKindKind.Prop; readonly value: Prop }
  | { readonly kind: CursorKindKind.ImportAttribute; readonly value: Prop }
  | { readonly kind: CursorKindKind.Decorator; readonly value: Expr }
  | { readonly kind: CursorKindKind.ParameterProperty; readonly value: Param }
  | { readonly kind: CursorKindKind.ParameterPattern; readonly value: Param }
  | { readonly kind: CursorKindKind.Binding; readonly first: Pat; readonly second: TypeNode | null; readonly third: Param | null }
  | { readonly kind: CursorKindKind.PatternWithDefault; readonly first: Pat; readonly second: Expr }
  | { readonly kind: CursorKindKind.RestPattern; readonly value: Pat }
  | { readonly kind: CursorKindKind.PatProp; readonly value: PatProp }
  | { readonly kind: CursorKindKind.Type; readonly value: TypeNode }
  | { readonly kind: CursorKindKind.TypeAnnotation; readonly value: TypeNode }
  | { readonly kind: CursorKindKind.TypeParams; readonly value: List<TypeParam> }
  | { readonly kind: CursorKindKind.TypeArgs; readonly value: List<TypeNode> }
  | { readonly kind: CursorKindKind.TypeParam; readonly value: TypeParam }
  | { readonly kind: CursorKindKind.ImportType; readonly value: TypeNode }
  | { readonly kind: CursorKindKind.TupleElem; readonly value: TupleElem }
  | { readonly kind: CursorKindKind.NamedTupleMember; readonly value: TupleElem }
  | { readonly kind: CursorKindKind.EntityName; readonly first: EntityName; readonly second: usize }
  | { readonly kind: CursorKindKind.ModuleName; readonly first: Module; readonly second: usize }
  | { readonly kind: CursorKindKind.InterfaceBody; readonly value: Interface }
  | { readonly kind: CursorKindKind.EnumBody; readonly value: Enum }
  | { readonly kind: CursorKindKind.EnumMember; readonly value: EnumMember }
  | { readonly kind: CursorKindKind.JsxOpening; readonly value: Jsx }
  | { readonly kind: CursorKindKind.JsxClosing; readonly value: Jsx }
  | { readonly kind: CursorKindKind.JsxContainer; readonly value: Expr };

function leaf(span: Span): Item {
  return new Item(span, { kind: CursorKindKind.Leaf });
}

function unmarkedLeaf(span: Span): Item {
  return new Item(span, { kind: CursorKindKind.UnmarkedLeaf });
}

class Walk implements Value {
  constructor(
    readonly file: File,
    /** True for Babel's tree, false for typescript-estree's. */
    readonly isBabel: boolean,
  ) {}

  text(): Bytes {
    return this.file.hir.text;
  }

  /** Prettier's `__contentEnd`: `end`, or, if a `;` comes right before `end`, the end of the code before that `;`. */
  contentEnd(end: u32): u32 {
    let x: u8 | null;
    if (end >= 1) {
      const all = this.text();
      const at = end - 1;
      x = at < all.length ? all[at] : null;
    } else {
      x = null;
    }
    if (x !== null && x === ch(";")) return skipTriviaBack(this.text(), (end - 1) >>> 0);
    return end;
  }

  /** Prettier's `locEnd` for a statement or, with `isExport`, for the `export` around it. */
  statementEnd(statement: Stmt, isExport: boolean): u32 {
    if (isExport) return this.contentEnd(statement.span().end);
    for (;;) {
      const span = statement.span();
      const kind = statement.kind();
      switch (kind.kind) {
        case StmtKindTag.If: {
          const yes = kind.yes;
          const no = kind.no;
          statement = no ?? yes;
          break;
        }
        case StmtKindTag.For:
          statement = kind.body;
          break;
        case StmtKindTag.ForIn:
          statement = kind.body;
          break;
        case StmtKindTag.ForOf:
          statement = kind.body;
          break;
        case StmtKindTag.While:
          statement = kind.body;
          break;
        case StmtKindTag.With:
          statement = kind.body;
          break;
        case StmtKindTag.Labeled:
          statement = kind.body;
          break;
        case StmtKindTag.Expr:
        case StmtKindTag.Import:
        case StmtKindTag.ExportNamed:
        case StmtKindTag.ExportStar:
        case StmtKindTag.ExportDefault:
        case StmtKindTag.Return:
        case StmtKindTag.Throw:
        case StmtKindTag.DoWhile:
        case StmtKindTag.Break:
        case StmtKindTag.Continue:
        case StmtKindTag.Debugger:
          return this.contentEnd(span.end);
        case StmtKindTag.Var: {
          const declarations = kind.value;
          const varDecl = declarations.last(VarDecl);
          return varDecl !== null ? varDecl.span().end : span.end;
        }
        default:
          return span.end;
      }
    }
  }

  statement(statement: Stmt): Item {
    "use inline";
    const isExport = statement.isExported();
    return new Item(Span.new(statement.span().start, this.statementEnd(statement, isExport)), {
      kind: CursorKindKind.Stmt,
      value: statement,
    });
  }

  /** The initializer in the head of a `for`: a declaration or an expression. */
  head(statement: Stmt): Item {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Expr) return this.expr(kind.value);
    return this.statement(statement);
  }

  expr(e: Expr): Item {
    const list = pinned(this.keptParentheses(e));
    if (list.length > 0) {
      const span = list.room[0];
      return new Item(span, { kind: CursorKindKind.Parenthesized, first: e, second: 1 });
    }
    return new Item(e.span(), { kind: CursorKindKind.Expr, value: e });
  }

  /**
   * Returns the parentheses around `e` that Prettier keeps as a `ParenthesizedExpression`, outermost first. Those
   * are the ones in Babel's tree that follow a type cast comment.
   */
  keptParentheses(e: Expr): Vec<Span> {
    const kept = pinned(new Vec<Span>(64));
    if (!this.isBabel || !e.isParenthesized()) return kept.moved();
    const text = this.text();
    const outer = e.outerSpan();
    const inner = e.span();
    let inner2 = inner;
    while (inner2.start > outer.start) {
      const open = Math.max(skipTriviaBack(text, inner2.start) - 1, 0);
      const close = skipTrivia(text, inner2.end);
      if (!(open < text.length && text[open] === ch("(")) || !(close < text.length && text[close] === ch(")"))) break;
      inner2 = Span.new(open, (close + 1) >>> 0);
      if (this.isAfterTypeCastComment(open)) kept.push(inner2);
    }
    reversePart(kept.room, 0, kept.length);
    return kept.moved();
  }

  /** True if the last comment before `at`, with only whitespace in between, passes Prettier's `isTypeCastComment`. */
  isAfterTypeCastComment(at: u32): boolean {
    const text = this.text();
    const from = skipTriviaBack(text, at);
    const trivia = from <= at && at <= text.length ? cut(text, from, at) : NOTHING;
    let rest = trivia;
    let lastComment: Bytes | null = null;
    while (rest.length > 0) {
      const tail = cut(rest, 1);
      let lhs: Bytes | null;
      let lhs2: Bytes;
      if (rest.length >= 2 && rest[0] === ch("/") && rest[1] === ch("*")) {
        const after = cut(rest, 2);
        const end = indexOf(after, letters("*/"));
        if (end !== null) {
          const from2 = end + 2;
          lhs = end <= after.length ? cut(after, 0, end) : null;
          lhs2 = from2 <= after.length ? cut(after, from2) : NOTHING;
        } else {
          lhs = null;
          lhs2 = OF_TEXT_TABLE;
        }
      } else if (rest.length >= 2 && rest[0] === ch("/") && rest[1] === ch("/")) {
        const after = cut(rest, 2);
        const fromIndexOfAny = indexOfAny(after, letters("\r\n")) ?? after.length;
        lhs = null;
        lhs2 = fromIndexOfAny <= after.length ? cut(after, fromIndexOfAny) : NOTHING;
      } else {
        lhs = lastComment;
        lhs2 = tail;
      }
      lastComment = lhs;
      rest = lhs2;
    }
    return lastComment !== null && startsWithText(lastComment, "*") && isTypeCastText(lastComment);
  }

  /**
   * Prettier turns `a && (b && c)` into `(a && b) && c` (`rebalanceLogicalTree`). Returns the operands in `e`'s
   * right side if that side has the same operator as `e`, and nothing otherwise.
   */
  static operandsInRightSide(e: Expr): Vec<Expr> {
    const operands = pinned(new Vec<Expr>(64));
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Binary) return operands.moved();
    const { op, right } = kind;
    let holds = !(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish);
    if (!holds) {
      const kind = right.kind();
      holds = !(kind.kind === ExprKindTag.Binary && kind.op === op);
    }
    if (holds) return operands.moved();
    const stack = pinned(new Vec<Expr>(96));
    stack.push(right);
    while (stack.length > 0) {
      const at = stack.pop();
      const kind = at.kind();
      if (kind.kind === ExprKindTag.Binary && kind.op === op) {
        const left = kind.left;
        stack.pushAll(kind.right, left);
      } else {
        operands.push(at);
      }
    }
    return operands.moved();
  }

  /** Appends the children of the `LogicalExpression` made of `e`'s left side and the first `count` of `operands`. */
  logicalParts(e: Expr, operands: Lasting<Expr[]>, count: usize, out: Pinned<Vec<Item>>): void {
    const kind = e.kind();
    const at = wrappingSub(count, 1);
    if (!(kind.kind === ExprKindTag.Binary && at < operands.length)) return;
    const { op, left } = kind;
    const last = operands[at];
    const at2 = wrappingSub(count, 2);
    let item: Item;
    if (at2 < operands.length) {
      const beforeLast = operands[at2];
      item = new Item(Span.new(left.span().start, beforeLast.span().end), { kind: CursorKindKind.Logical, first: e, second: count - 1 });
    } else {
      item = this.leftOperand(op, left);
    }
    out.push(item);
    out.push(this.expr(last));
  }

  /** Returns the item for `left`, the left side of a binary expression with operator `op`. */
  leftOperand(op: BinOp, left: Expr): Item {
    const expr = this.expr(left);
    const kind = expr.kind;
    const leftKind = left.kind();
    if (kind.kind === CursorKindKind.Expr && leftKind.kind === ExprKindTag.Binary) {
      const leftOp = leftKind.op;
      if (leftOp !== BinOp.Comma && shouldFlatten(op, leftOp)) {
        return new Item(expr.span, { kind: CursorKindKind.FlattenedOperand, value: left });
      }
    }
    return expr;
  }

  ty(ty: TypeNode): Item {
    const ty2 = withoutLoneOperator(ty);
    return new Item(ty2.span(), { kind: CursorKindKind.Type, value: ty2 });
  }

  typeAnnotation(ty: TypeNode): Item {
    "use inline";
    return new Item(ty.annotationSpan(), { kind: CursorKindKind.TypeAnnotation, value: ty });
  }

  typeParams(params: List<TypeParam>): Item | null {
    "use inline";
    const span = params.angleBracketsSpan2();
    return span !== null ? new Item(span, { kind: CursorKindKind.TypeParams, value: params }) : null;
  }

  typeArgs(args: List<TypeNode>): Item | null {
    "use inline";
    const span = args.angleBracketsSpan();
    return span !== null ? new Item(span, { kind: CursorKindKind.TypeArgs, value: args }) : null;
  }

  entityName(name: EntityName, count: usize): Item | null {
    const first = name.first();
    if (first === null) return null;
    if (count < 1) return null;
    const last = name.get(count - 1);
    if (last === null) return null;
    return count === 1
      ? leaf(first.span())
      : new Item(Span.new(first.span().start, last.span().end), { kind: CursorKindKind.EntityName, first: name, second: count });
  }

  /** Returns the module that the name at `index` in `namespace A.B.C` belongs to. */
  static nestedModule(module: Module, index: usize): Module | null {
    "use inline";
    let at = module;
    for (let i = 0; i < index; i++) {
      const nested = at.nested();
      if (nested === null) return null;
      at = nested;
    }
    return at;
  }

  moduleName(module: Module, count: usize): Item | null {
    if (count < 1) return null;
    const last = Walk.nestedModule(module, count - 1);
    if (last === null) return null;
    return count === 1
      ? leaf(module.nameSpan())
      : new Item(Span.new(module.nameSpan().start, last.nameSpan().end), { kind: CursorKindKind.ModuleName, first: module, second: count });
  }

  /** The name of a property or a member. */
  key(key: Key): Item {
    const span = key.innerSpan(this.file);
    const kind = key.kind;
    if (kind.kind === KeyKindTag.Computed) return this.expr(kind.value);
    if (kind.kind === KeyKindTag.Private) return this.privateName(span);
    if (key.isJsx) return this.jsxName(span);
    return new Item(span, { kind: CursorKindKind.Name });
  }

  /** Babel has an `Identifier` in a `PrivateName`. */
  privateName(span: Span): Item {
    "use inline";
    if (this.isBabel) return new Item(span, { kind: CursorKindKind.LeafIn, value: Span.new((span.start + 1) >>> 0, span.end) });
    return leaf(span);
  }

  /** `a`, `a-b`, or `a:b`, which is a `JSXNamespacedName`. */
  jsxName(span: Span): Item {
    const namespaceAndName = jsxNamespaceAndName(this.file, span.start);
    if (namespaceAndName !== null) {
      const [namespace, name] = namespaceAndName;
      return new Item(span, { kind: CursorKindKind.Leaves, first: namespace, second: name });
    }
    return leaf(span);
  }

  decorators(modifiers: List<Modifier>, out: Pinned<Vec<Item>>): void {
    for (const modifier of modifiers.each(Modifier)) {
      const expression = modifier.decorator();
      if (expression !== null) out.push(new Item(modifier.span(), { kind: CursorKindKind.Decorator, value: expression }));
    }
  }

  /** Prettier's `locStart`: a node starts with its first decorator. */
  static withDecorators(span: Span, modifiers: List<Modifier>): Span {
    const first = modifiers.find(Modifier, modifier => modifier.decorator() !== null);
    return Span.new(first !== null ? Math.min(first.span().start, span.start) : span.start, span.end);
  }

  binding(pat: Pat, ty: TypeNode | null, span: Span): Item {
    "use inline";
    return new Item(span, { kind: CursorKindKind.Binding, first: pat, second: ty, third: null });
  }

  pattern(pat: Pat): Item {
    return this.binding(pat, null, pat.span());
  }

  param(param: Param): Item {
    if (param.modifiers().some(Modifier, modifier => modifier.decorator() === null)) {
      return new Item(Walk.withDecorators(param.span(), param.modifiers()), { kind: CursorKindKind.ParameterProperty, value: param });
    }
    const inner = this.paramWithoutModifiers(param);
    const span = Walk.withDecorators(inner.span, param.modifiers());
    const kind = inner.kind;
    const kind2: CursorKind =
      kind.kind === CursorKindKind.Binding ? { kind: CursorKindKind.Binding, first: kind.first, second: kind.second, third: param } : kind;
    return new Item(span, kind2);
  }

  paramWithoutModifiers(param: Param): Item {
    if (param.isRest() || param.default() !== null) {
      return new Item(param.spanWithoutModifiers(), { kind: CursorKindKind.ParameterPattern, value: param });
    }
    return this.binding(param.pat(), param.ty(), param.bindingSpan());
  }

  functionParts(func: Func, hasName: boolean, out: Pinned<Vec<Item>>): void {
    if (hasName) {
      const name = func.getName();
      const item = name !== null ? leaf(name.span()) : null;
      if (item !== null) out.push(item);
    }
    const typeParams = this.typeParams(func.typeParams());
    if (typeParams !== null) out.push(typeParams);
    const thisParam = func.thisParam();
    const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const iterator: Pinned<Iter<Param>> = func.params().intoIter();
    for (const item of all) out.push(this.param(item));
    for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) out.push(this.param(next));
    const returnType = func.returnType();
    const item = returnType !== null ? this.typeAnnotation(returnType) : null;
    if (item !== null) out.push(item);
    const body = func.body();
    switch (body.kind) {
      case FnBodyKind.None:
        return;
      case FnBodyKind.Expr:
        out.push(this.expr(body.value));
        return;
      case FnBodyKind.Block: {
        const statements = body.value;
        const span = func.bodySpan();
        if (span !== null) out.push(new Item(span, { kind: CursorKindKind.Statements, value: statements }));
        return;
      }
    }
  }

  /** A method's function. In Babel's tree its parts are children of the method itself. */
  methodValue(func: Func, out: Pinned<Vec<Item>>): void {
    "use inline";
    if (this.isBabel) {
      this.functionParts(func, false, out);
      return;
    }
    out.push(new Item(func.spanFromParams(), { kind: CursorKindKind.Func, first: func, second: false }));
  }

  classParts(class_: Class, out: Pinned<Vec<Item>>): void {
    this.decorators(class_.modifiers(), out);
    const name = class_.getName();
    const item = name !== null ? leaf(name.span()) : null;
    if (item !== null) out.push(item);
    const typeParams = this.typeParams(class_.typeParams());
    if (typeParams !== null) out.push(typeParams);
    const extends2 = class_.extends();
    const item2 = extends2 !== null ? this.expr(extends2) : null;
    if (item2 !== null) out.push(item2);
    const typeArgs = this.typeArgs(class_.extendsArgs());
    if (typeArgs !== null) out.push(typeArgs);
    for (const implement of class_.implements().each(TypeNode)) out.push(this.ty(implement));
    out.push(new Item(class_.bodySpan(), { kind: CursorKindKind.ClassBody, value: class_ }));
  }

  member(member: Member): Item {
    return new Item(Walk.withDecorators(member.span(), member.modifiers()), { kind: CursorKindKind.Member, value: member });
  }

  memberParts(member: Member, out: Pinned<Vec<Item>>): void {
    this.decorators(member.modifiers(), out);
    const key = member.key();
    const item = key !== null ? this.key(key) : null;
    let key2: Item | null;
    if (item !== null) {
      key2 = item;
    } else {
      const constructorKeyword = member.constructorKeyword();
      key2 = constructorKeyword !== null ? leaf(constructorKeyword.span()) : null;
    }
    const kind = member.kind();
    const func = member.func();
    if (kind === MemberKind.StaticBlock && func !== null) {
      const body = func.body();
      if (body.kind === FnBodyKind.Block) {
        const statements = body.value;
        for (const statement of statements.each(Stmt)) out.push(this.statement(statement));
        return;
      }
      return;
    }
    if (
      (kind === MemberKind.IndexSignature || kind === MemberKind.CallSignature || kind === MemberKind.ConstructSignature) &&
      func !== null
    ) {
      this.functionParts(func, false, out);
      return;
    }
    if (func !== null && member.isSignature()) {
      if (key2 !== null) out.push(key2);
      this.functionParts(func, false, out);
      return;
    }
    if (func !== null) {
      if (key2 !== null) out.push(key2);
      this.methodValue(func, out);
      return;
    }
    if (key2 !== null) out.push(key2);
    const ty = member.ty();
    const item2 = ty !== null ? this.typeAnnotation(ty) : null;
    if (item2 !== null) out.push(item2);
    const init = member.init();
    const item3 = init !== null ? this.expr(init) : null;
    if (item3 !== null) out.push(item3);
  }

  propParts(prop: Prop, out: Pinned<Vec<Item>>): void {
    if (prop.isJsxAttribute()) {
      const key = prop.key();
      const item = key !== null ? this.key(key) : null;
      if (item !== null) out.push(item);
      const expr = prop.value();
      const item2 = expr !== null ? this.jsxChild(expr) : null;
      if (item2 !== null) out.push(item2);
      return;
    }
    const kind = prop.kind();
    const func = prop.func();
    if (kind === PropKind.Spread) {
      const expr = prop.value();
      const item = expr !== null ? this.expr(expr) : null;
      if (item !== null) out.push(item);
      return;
    }
    if ((kind === PropKind.Method || kind === PropKind.Getter || kind === PropKind.Setter) && func !== null) {
      const key = prop.key();
      const item = key !== null ? this.key(key) : null;
      if (item !== null) out.push(item);
      this.methodValue(func, out);
      return;
    }
    const key = prop.key();
    const item = key !== null ? this.key(key) : null;
    if (item !== null) out.push(item);
    const expr = prop.value();
    const item2 = expr !== null ? this.expr(expr) : null;
    if (item2 !== null) out.push(item2);
  }

  /**
   * A child of a JSX element, or an attribute's value. If it's in braces, it's wrapped in a
   * `JSXExpressionContainer`.
   */
  jsxChild(e: Expr): Item {
    const span = e.jsxContainerSpan();
    const kind = e.kind();
    if (span !== null && kind.kind === ExprKindTag.Spread) {
      // `{}` contains a `JSXEmptyExpression`.
      return new Item(span, { kind: CursorKindKind.Expr, value: e });
    }
    if (span !== null && kind.kind === ExprKindTag.Missing) {
      return new Item(span, { kind: CursorKindKind.LeafIn, value: span.shrink(1, 1) });
    }
    if (span !== null) return new Item(span, { kind: CursorKindKind.JsxContainer, value: e });
    return this.expr(e);
  }

  static importSpec(spec: ImportSpec): Item {
    return new Item(spec.span(), { kind: CursorKindKind.Leaves, first: spec.imported().span(), second: spec.local().span() });
  }

  static exportSpec(spec: ExportSpec): Item {
    return new Item(spec.span(), { kind: CursorKindKind.Leaves, first: spec.local().span(), second: spec.exported().span() });
  }

  importAttributes(statement: Stmt, out: Pinned<Vec<Item>>): void {
    const statementImportAttributes = statement.importAttributes();
    const all: Lasting<ImportAttributes[]> = statementImportAttributes !== null ? [statementImportAttributes] : [];
    for (const part of all) {
      for (const it of part.entries().each(Prop)) out.push(new Item(it.span(), { kind: CursorKindKind.ImportAttribute, value: it }));
    }
  }

  static label(statement: Stmt): Item | null {
    const statementLabel = statement.label();
    return statementLabel !== null ? leaf(statementLabel.span()) : null;
  }

  /** A template's text between its delimiters. `span` includes the delimiters. */
  static templateElement(span: Span, isLast: boolean): Item {
    "use inline";
    return leaf(span.shrink(1, isLast ? 1 : 2));
  }

  expressionParts(e: Expr, out: Pinned<Vec<Item>>): void {
    const kind = e.kind();
    let call: Call;
    let operand: Expr;
    let expr: Expr;
    let ty: TypeNode;
    arm3: {
      arm2: {
        switch (kind.kind) {
          case ExprKindTag.Missing:
          case ExprKindTag.Ident:
          case ExprKindTag.This:
          case ExprKindTag.Super:
          case ExprKindTag.Null:
          case ExprKindTag.True:
          case ExprKindTag.False:
          case ExprKindTag.Number:
          case ExprKindTag.String:
          case ExprKindTag.BigInt:
          case ExprKindTag.Regex:
            return;
          case ExprKindTag.PrivateIdentifier: {
            const kind = this.privateName(e.span()).kind;
            if (kind.kind === CursorKindKind.LeafIn) {
              const span = kind.value;
              out.push(leaf(span));
              return;
            }
            return;
          }
          case ExprKindTag.ImportMeta:
          case ExprKindTag.NewTarget: {
            const metaPropertySpans = e.metaPropertySpans();
            if (metaPropertySpans !== null) {
              const [meta, property] = metaPropertySpans;
              out.pushAll(leaf(meta), leaf(property));
              return;
            }
            return;
          }
          case ExprKindTag.Template: {
            const template = kind.value;
            const count = template.quasiCount();
            for (let i = 0; i < count; i++) out.push(Walk.templateElement(template.quasiSpan(i), i + 1 === count));
            for (const getExpr of template.getExprs().each(Expr)) out.push(this.expr(getExpr));
            return;
          }
          case ExprKindTag.TaggedTemplate: {
            const call = kind.value;
            out.push(this.expr(call.callee()));
            const typeArgs = this.typeArgs(call.typeArgs());
            if (typeArgs !== null) out.push(typeArgs);
            const template = call.template();
            const item = template !== null ? this.expr(template) : null;
            if (item !== null) out.push(item);
            return;
          }
          case ExprKindTag.Array: {
            const elements = kind.value;
            for (const element of elements.each(Expr)) {
              if (element.isMissing()) continue;
              out.push(this.expr(element));
            }
            return;
          }
          case ExprKindTag.Object: {
            const props = kind.value;
            for (const it of props.each(Prop)) out.push(new Item(it.span(), { kind: CursorKindKind.Prop, value: it }));
            return;
          }
          case ExprKindTag.Fn: {
            const func = kind.value;
            this.functionParts(func, true, out);
            return;
          }
          case ExprKindTag.Class: {
            const class_ = kind.value;
            this.classParts(class_, out);
            return;
          }
          case ExprKindTag.Dot: {
            const { obj, name } = kind;
            out.push(this.expr(obj));
            out.push(startsWithText(name.bytes(), "#") ? this.privateName(name.span()) : leaf(name.span()));
            return;
          }
          case ExprKindTag.Index: {
            const { obj, index } = kind;
            out.pushAll(this.expr(obj), this.expr(index));
            return;
          }
          case ExprKindTag.Call:
            call = kind.value;
            break;
          case ExprKindTag.New:
            call = kind.value;
            break;
          case ExprKindTag.Unary:
            operand = kind.operand;
            break arm2;
          case ExprKindTag.Spread:
            operand = kind.value;
            break arm2;
          case ExprKindTag.Await:
            operand = kind.value;
            break arm2;
          case ExprKindTag.AsConst: {
            const operand = kind.value;
            // `const` is a `TSTypeReference` with an `Identifier` in it.
            out.push(this.expr(operand));
            const span = e.constKeywordSpan();
            if (span !== null) out.push(new Item(span, { kind: CursorKindKind.LeafIn, value: span }));
            return;
          }
          case ExprKindTag.NonNull: {
            const all = e.file.hir.nonNullEnds;
            const x = all.length === 0;
            let ends: Lasting<[ExprId, u32][]>;
            if (x) {
              ends = all;
            } else {
              const first = partitionPoint(all, 0, all.length, it => it[0] < e.id);
              const count = partitionPoint(all, first, all.length, it => it[0] === e.id);
              ends = subarray(all, first, first + count);
            }
            const start = e.span().start;
            const nonNullEnds = e.file.hir.nonNullEnds;
            const nonNullEndsX = nonNullEnds.length === 0;
            let ends2: Lasting<[ExprId, u32][]>;
            if (nonNullEndsX) {
              ends2 = nonNullEnds;
            } else {
              const first = partitionPoint(nonNullEnds, 0, nonNullEnds.length, it => it[0] < e.id);
              const count = partitionPoint(nonNullEnds, first, nonNullEnds.length, it => it[0] === e.id);
              ends2 = subarray(nonNullEnds, first, first + count);
            }
            const start2 = e.span().start;
            this.nonNullParts(e, ends2.length, out);
            return;
          }
          case ExprKindTag.Binary: {
            const inRightSide = pinned(Walk.operandsInRightSide(e));
            if (inRightSide.length !== 0) {
              this.logicalParts(e, inRightSide.all(), inRightSide.length, out);
              return;
            }
            const operands = pinned(e.sequence());
            const x = operands.length;
            const kind = e.kind();
            if (x === 1 && kind.kind === ExprKindTag.Binary) {
              const { op, left, right } = kind;
              out.pushAll(this.leftOperand(op, left), this.expr(right));
              return;
            }
            for (const operand of operands.all()) out.push(this.expr(operand));
            return;
          }
          case ExprKindTag.Assign: {
            const { target, value } = kind;
            out.pushAll(this.expr(target), this.expr(value));
            return;
          }
          case ExprKindTag.Cond: {
            const { test, yes, no } = kind;
            out.pushAll(this.expr(test), this.expr(yes), this.expr(no));
            return;
          }
          case ExprKindTag.Yield: {
            const value = kind.value;
            const item = value !== null ? this.expr(value) : null;
            if (item !== null) out.push(item);
            return;
          }
          case ExprKindTag.As: {
            const { expr: expr2, ty: ty2 } = kind;
            expr = expr2;
            ty = ty2;
            break arm3;
          }
          case ExprKindTag.Satisfies: {
            const { expr: expr2, ty: ty2 } = kind;
            expr = expr2;
            ty = ty2;
            break arm3;
          }
          case ExprKindTag.Instantiation: {
            const { expr, typeArgs } = kind;
            out.push(this.expr(expr));
            const typeArgs2 = this.typeArgs(typeArgs);
            if (typeArgs2 !== null) out.push(typeArgs2);
            return;
          }
          case ExprKindTag.Jsx: {
            const jsx = kind.value;
            out.push(
              jsx.isFragment() ? leaf(jsx.openingSpan()) : new Item(jsx.openingSpan(), { kind: CursorKindKind.JsxOpening, value: jsx }),
            );
            const iterator = pinned(jsx.childrenWithWhitespace());
            for (let child = iterator.next(); child !== null; child = iterator.next()) {
              let item: Item;
              switch (child.kind) {
                case JsxChildKind.Expr: {
                  const child2 = child.value;
                  if (child2.isJsxText()) {
                    item = new Item(child2.span(), { kind: CursorKindKind.JsxText, value: e.span().start });
                    break;
                  }
                  const child3 = child.value;
                  item = this.jsxChild(child3);
                  break;
                }
                case JsxChildKind.Whitespace: {
                  const span = child.value;
                  item = new Item(span, { kind: CursorKindKind.JsxText, value: e.span().start });
                  break;
                }
              }
              out.push(item);
            }
            const span = jsx.closingSpan();
            const item =
              span !== null ? (jsx.isFragment() ? leaf(span) : new Item(span, { kind: CursorKindKind.JsxClosing, value: jsx })) : null;
            if (item !== null) out.push(item);
            return;
          }
          case ExprKindTag.ImportCall:
            for (const arg of kind.args.each(Expr)) {
              if (arg.isMissing()) continue;
              out.push(this.expr(arg));
            }
            return;
        }
        out.push(this.expr(call.callee()));
        const typeArgs = this.typeArgs(call.typeArgs());
        if (typeArgs !== null) out.push(typeArgs);
        for (const arg of call.args().each(Expr)) out.push(this.expr(arg));
        return;
      }
      out.push(this.expr(operand));
      return;
    }
    out.pushAll(this.expr(expr), this.ty(ty));
  }

  /** Appends the child of the `TSNonNullExpression` in `e` that contains `inner` others. */
  nonNullParts(e: Expr, inner: usize, out: Pinned<Vec<Item>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.NonNull) return;
    const operand = kind.value;
    if (inner >= 1) {
      const at = inner - 1;
      const all = e.file.hir.nonNullEnds;
      const x = all.length === 0;
      let ends: Lasting<[ExprId, u32][]>;
      if (x) {
        ends = all;
      } else {
        const first = partitionPoint(all, 0, all.length, it => it[0] < e.id);
        const count = partitionPoint(all, first, all.length, it => it[0] === e.id);
        ends = subarray(all, first, first + count);
      }
      const start = e.span().start;
      const nonNullEnds = e.file.hir.nonNullEnds;
      const nonNullEndsX = nonNullEnds.length === 0;
      let ends2: Lasting<[ExprId, u32][]>;
      if (nonNullEndsX) {
        ends2 = nonNullEnds;
      } else {
        const first = partitionPoint(nonNullEnds, 0, nonNullEnds.length, it => it[0] < e.id);
        const count = partitionPoint(nonNullEnds, first, nonNullEnds.length, it => it[0] === e.id);
        ends2 = subarray(nonNullEnds, first, first + count);
      }
      const start2 = e.span().start;
      const span = at < ends2.length ? Span.new(start2, ends2[at][1]) : null;
      if (span !== null) {
        out.push(new Item(span, { kind: CursorKindKind.NonNull, first: e, second: inner - 1 }));
        return;
      }
    }
    out.push(this.expr(operand));
  }

  jsxTag(tag: Expr | null): Item | null {
    "use inline";
    if (tag === null) return null;
    return tag.kind().kind === ExprKindTag.Dot ? this.expr(tag) : this.jsxName(tag.span());
  }

  declarationParts(statement: Stmt, out: Pinned<Vec<Item>>): void {
    const kind = statement.kind();
    let e: Expr;
    let left: Stmt;
    let expr: Expr;
    let body: Stmt;
    let test: Expr;
    let body2: Stmt;
    arm3: {
      arm2: {
        switch (kind.kind) {
          case StmtKindTag.Empty:
          case StmtKindTag.Debugger:
            return;
          case StmtKindTag.Break:
          case StmtKindTag.Continue: {
            const label = Walk.label(statement);
            if (label !== null) out.push(label);
            return;
          }
          case StmtKindTag.Expr:
            e = kind.value;
            break;
          case StmtKindTag.Throw:
            e = kind.value;
            break;
          case StmtKindTag.ExportDefault:
            e = kind.value;
            break;
          case StmtKindTag.ExportAssign:
            e = kind.value;
            break;
          case StmtKindTag.Return: {
            const e = kind.value;
            const item = e !== null ? this.expr(e) : null;
            if (item !== null) out.push(item);
            return;
          }
          case StmtKindTag.Var: {
            const declarations = kind.value;
            for (const it of declarations.each(VarDecl)) out.push(new Item(it.span(), { kind: CursorKindKind.VarDecl, value: it }));
            return;
          }
          case StmtKindTag.Fn: {
            const func = kind.value;
            this.functionParts(func, true, out);
            return;
          }
          case StmtKindTag.Class: {
            const class_ = kind.value;
            this.classParts(class_, out);
            return;
          }
          case StmtKindTag.Interface: {
            const interface_ = kind.value;
            out.push(leaf(interface_.getName().span()));
            const typeParams = this.typeParams(interface_.typeParams());
            if (typeParams !== null) out.push(typeParams);
            for (const extend of interface_.extends().each(TypeNode)) out.push(this.ty(extend));
            out.push(new Item(interface_.bodySpan(), { kind: CursorKindKind.InterfaceBody, value: interface_ }));
            return;
          }
          case StmtKindTag.TypeAlias: {
            const alias = kind.value;
            out.push(leaf(alias.getName().span()));
            const typeParams = this.typeParams(alias.typeParams());
            if (typeParams !== null) out.push(typeParams);
            out.push(this.ty(alias.ty()));
            return;
          }
          case StmtKindTag.Enum: {
            const declaration = kind.value;
            out.push(leaf(declaration.getName().span()));
            out.push(new Item(declaration.bodySpan(), { kind: CursorKindKind.EnumBody, value: declaration }));
            return;
          }
          case StmtKindTag.Module: {
            const module = kind.value;
            let count: usize = 1;
            let innermost = module;
            for (let nested = innermost.nested(); nested !== null; nested = innermost.nested()) {
              count += 1;
              innermost = nested;
            }
            const moduleName = this.moduleName(module, count);
            if (moduleName !== null) out.push(moduleName);
            const span = innermost.bodySpan();
            const item = span !== null ? new Item(span, { kind: CursorKindKind.Statements, value: innermost.body() }) : null;
            if (item !== null) out.push(item);
            return;
          }
          case StmtKindTag.If: {
            const { test, yes } = kind;
            const no = kind.no;
            out.pushAll(this.expr(test), this.statement(yes));
            const item = no !== null ? this.statement(no) : null;
            if (item !== null) out.push(item);
            return;
          }
          case StmtKindTag.For: {
            const init = kind.init;
            const test = kind.test;
            const update = kind.update;
            const body = kind.body;
            const item = init !== null ? this.head(init) : null;
            if (item !== null) out.push(item);
            const item2 = test !== null ? this.expr(test) : null;
            if (item2 !== null) out.push(item2);
            const item3 = update !== null ? this.expr(update) : null;
            if (item3 !== null) out.push(item3);
            out.push(this.statement(body));
            return;
          }
          case StmtKindTag.ForIn: {
            const { left: left2, expr: expr2, body: body2 } = kind;
            left = left2;
            expr = expr2;
            body = body2;
            break arm2;
          }
          case StmtKindTag.ForOf: {
            const { left: left2, expr: expr2, body: body2 } = kind;
            left = left2;
            expr = expr2;
            body = body2;
            break arm2;
          }
          case StmtKindTag.While: {
            const { test: test2, body } = kind;
            test = test2;
            body2 = body;
            break arm3;
          }
          case StmtKindTag.DoWhile: {
            const body = kind.body;
            test = kind.test;
            body2 = body;
            break arm3;
          }
          case StmtKindTag.Block: {
            const statements = kind.value;
            for (const statement of statements.each(Stmt)) out.push(this.statement(statement));
            return;
          }
          case StmtKindTag.With: {
            const { object, body } = kind;
            out.pushAll(this.expr(object), this.statement(body));
            return;
          }
          case StmtKindTag.Switch: {
            const { expr, cases } = kind;
            out.push(this.expr(expr));
            for (const it of cases.each(Case)) out.push(new Item(it.span(), { kind: CursorKindKind.Case, value: it }));
            return;
          }
          case StmtKindTag.Try: {
            const block = kind.block;
            const finalizer = kind.finalizer;
            out.push(this.statement(block));
            const span = statement.catchClauseSpan();
            if (span !== null) out.push(new Item(span, { kind: CursorKindKind.CatchClause, value: statement }));
            const item = finalizer !== null ? this.statement(finalizer) : null;
            if (item !== null) out.push(item);
            return;
          }
          case StmtKindTag.Labeled: {
            const body = kind.body;
            const label = Walk.label(statement);
            if (label !== null) out.push(label);
            out.push(this.statement(body));
            return;
          }
          case StmtKindTag.Import: {
            const import_ = kind.value;
            const local2 = import_.default();
            const item = local2 !== null ? new Item(local2.span(), { kind: CursorKindKind.LeafIn, value: local2.span() }) : null;
            if (item !== null) out.push(item);
            const span = import_.namespaceSpan();
            const local = import_.namespace();
            if (span !== null && local !== null) out.push(new Item(span, { kind: CursorKindKind.LeafIn, value: local.span() }));
            for (const importSpec of import_.named().each(ImportSpec)) out.push(Walk.importSpec(importSpec));
            const specSpan = import_.specSpan();
            if (specSpan !== null) out.push(leaf(specSpan));
            this.importAttributes(statement, out);
            return;
          }
          case StmtKindTag.ExportNamed: {
            const export_ = kind.value;
            for (const item of export_.items().each(ExportSpec)) out.push(Walk.exportSpec(item));
            const span = export_.specSpan();
            if (span !== null) out.push(leaf(span));
            this.importAttributes(statement, out);
            return;
          }
          case StmtKindTag.ExportStar: {
            if (kind.alias !== null) {
              const alias = kind.alias;
              if (this.isBabel) {
                // In Babel's tree, `* as a` is an `ExportNamespaceSpecifier`.
                const star = skipTrivia(this.text(), (statement.span().start + ("export".length >>> 0)) >>> 0);
                out.push(new Item(Span.new(star, alias.span().end), { kind: CursorKindKind.LeafIn, value: alias.span() }));
                const span = statement.moduleSpecifierSpan();
                if (span !== null) out.push(leaf(span));
                this.importAttributes(statement, out);
                return;
              }
            }
            const alias = kind.alias;
            const span = statement.moduleSpecifierSpan();
            if (span !== null) out.push(leaf(span));
            this.importAttributes(statement, out);
            const item = alias !== null ? leaf(alias.span()) : null;
            if (item !== null) out.push(item);
            return;
          }
          case StmtKindTag.ImportEquals: {
            const import_ = kind.value;
            out.push(leaf(import_.getName().span()));
            const target = import_.target();
            const span = import_.requireSpan();
            const specifier = statement.moduleSpecifierSpan();
            if (target.kind === ImportEqualsTargetKind.Entity) {
              const name = target.value;
              const entityName = this.entityName(name, name.len());
              if (entityName !== null) out.push(entityName);
              return;
            }
            if (span !== null && specifier !== null) {
              out.push(new Item(span, { kind: CursorKindKind.LeafIn, value: specifier }));
              return;
            }
            return;
          }
          case StmtKindTag.ExportAsNamespace: {
            const namespaceExportName = statement.namespaceExportName();
            const item = namespaceExportName !== null ? leaf(namespaceExportName.span()) : null;
            if (item !== null) out.push(item);
            return;
          }
        }
        // Babel has a `DirectiveLiteral` in a `Directive`, which has the same shape.
        out.push(this.expr(e));
        return;
      }
      out.pushAll(this.head(left), this.expr(expr), this.statement(body));
      return;
    }
    // The order of Prettier's visitor keys.
    out.pushAll(this.statement(body2), this.expr(test));
  }

  typeParts(ty: TypeNode, out: Pinned<Vec<Item>>): void {
    const span = ty.span();
    const kind = ty.kind();
    {
      let expr: Expr;
      let args: List<TypeNode>;
      let types: List<TypeNode>;
      let operand: TypeNode;
      arm3: {
        arm2: {
          arm: {
            switch (kind.kind) {
              case TypeKindTag.Error:
              case TypeKindTag.Keyword:
                return;
              case TypeKindTag.StringLit:
                if (startsWithText(ty.text(), "`")) {
                  // A `TSLiteralType` with the literal in it.
                  out.push(new Item(span, { kind: CursorKindKind.LeafIn, value: span.shrink(1, 1) }));
                  return;
                }
                out.push(leaf(span));
                return;
              case TypeKindTag.BoolLit:
                out.push(leaf(span));
                return;
              case TypeKindTag.NumberLit:
              case TypeKindTag.BigIntLit: {
                const starts = startsWithText(ty.text(), "-");
                out.push(
                  starts
                    ? new Item(span, {
                        kind: CursorKindKind.LeafIn,
                        value: Span.new(skipTrivia(this.text(), (span.start + 1) >>> 0), span.end),
                      })
                    : leaf(span),
                );
                return;
              }
              case TypeKindTag.Heritage: {
                const { expr: expr2, args: args2 } = kind;
                expr = expr2;
                args = args2;
                break arm;
              }
              case TypeKindTag.Typeof: {
                const { expr: expr2, args: args2 } = kind;
                expr = expr2;
                args = args2;
                break arm;
              }
              case TypeKindTag.Ref: {
                const { name, args } = kind;
                const entityName: Item | null = this.entityName(name, name.len());
                if (entityName !== null) out.push(entityName);
                const typeArgs: Item | null = this.typeArgs(args);
                if (typeArgs !== null) out.push(typeArgs);
                return;
              }
              case TypeKindTag.Import:
                if (kind.isTypeof) {
                  const span: Span | null = ty.importSpan();
                  if (span !== null) {
                    out.push(new Item(span, { kind: CursorKindKind.ImportType, value: ty }));
                  }
                  return;
                }
                this.importTypeParts(ty, out);
                return;
              case TypeKindTag.Template: {
                const types = kind.value;
                const template: TypeTemplate | null = ty.asTemplate();
                if (template !== null) {
                  const count = template.quasiCount();
                  for (let i = 0; i < count; i++) {
                    out.push(Walk.templateElement(template.quasiSpan(i), i + 1 === count));
                  }
                }
                for (const type2 of types.each(TypeNode)) {
                  out.push(this.ty(type2));
                }
                return;
              }
              case TypeKindTag.Union:
                types = kind.value;
                break arm2;
              case TypeKindTag.Intersection:
                types = kind.value;
                break arm2;
              case TypeKindTag.Array:
                operand = kind.value;
                break arm3;
              case TypeKindTag.Keyof:
                operand = kind.value;
                break arm3;
              case TypeKindTag.Readonly:
                operand = kind.value;
                break arm3;
              case TypeKindTag.Unique:
                operand = kind.value;
                break arm3;
              case TypeKindTag.UniqueSymbol: {
                const span: Span | null = ty.uniqueSymbolKeywordSpan();
                if (span !== null) out.push(leaf(span));
                return;
              }
              case TypeKindTag.Tuple: {
                const elements = kind.value;
                for (const element of elements.each(TupleElem)) {
                  out.push(this.tupleElement(element));
                }
                return;
              }
              case TypeKindTag.Fn: {
                const func = kind.value;
                this.functionParts(func, false, out);
                return;
              }
              case TypeKindTag.Object: {
                const members = kind.value;
                for (const member of members.each(Member)) {
                  out.push(this.member(member));
                }
                return;
              }
              case TypeKindTag.Cond: {
                const { check_, extends_, yes, no } = kind;
                out.pushAll(this.ty(check_), this.ty(extends_), this.ty(yes), this.ty(no));
                return;
              }
              case TypeKindTag.Infer: {
                const param = kind.value;
                out.push(new Item(param.span(), { kind: CursorKindKind.TypeParam, value: param }));
                return;
              }
              case TypeKindTag.Mapped: {
                const mapped = kind.value;
                out.push(leaf(mapped.param().getName().span()));
                const constraint: TypeNode | null = mapped.param().constraint();
                const item: Item | null = constraint !== null ? this.ty(constraint) : null;
                if (item !== null) out.push(item);
                const nameType: TypeNode | null = mapped.nameType();
                const item2: Item | null = nameType !== null ? this.ty(nameType) : null;
                if (item2 !== null) out.push(item2);
                const ty: TypeNode | null = mapped.ty();
                const item3: Item | null = ty !== null ? this.ty(ty) : null;
                if (item3 !== null) out.push(item3);
                return;
              }
              case TypeKindTag.IndexedAccess: {
                const { obj, index } = kind;
                out.pushAll(this.ty(obj), this.ty(index));
                return;
              }
              case TypeKindTag.Predicate: {
                const asserted: TypeNode | null = kind.ty;
                const predicateParam: Ident | null = ty.predicateParam();
                const item: Item | null = predicateParam !== null ? leaf(predicateParam.span()) : null;
                if (item !== null) out.push(item);
                // This `TSTypeAnnotation` has no `:`.
                const item2: Item | null =
                  asserted !== null ? new Item(asserted.outerSpan(), { kind: CursorKindKind.TypeAnnotation, value: asserted }) : null;
                if (item2 !== null) out.push(item2);
                return;
              }
            }
            unreachable();
          }
          out.push(this.expr(expr));
          const typeArgs: Item | null = this.typeArgs(args);
          if (typeArgs !== null) out.push(typeArgs);
          return;
        }
        for (const type2 of types.each(TypeNode)) {
          out.push(this.ty(type2));
        }
        return;
      }
      out.push(this.ty(operand));
    }
  }

  importTypeParts(ty: TypeNode, out: Pinned<Vec<Item>>): void {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Import) return;
    const { name, args } = kind;
    const span = ty.importSourceSpan();
    if (span !== null) out.push(leaf(span));
    const importAttributes = ty.importAttributes();
    const item = importAttributes !== null ? leaf(importAttributes.optionsSpan()) : null;
    if (item !== null) out.push(item);
    const entityName = this.entityName(name, name.len());
    if (entityName !== null) out.push(entityName);
    const typeArgs = this.typeArgs(args);
    if (typeArgs !== null) out.push(typeArgs);
  }

  tupleElement(element: TupleElem): Item {
    if (element.getName() !== null || element.isRest() || element.isOptional()) {
      return new Item(element.span(), { kind: CursorKindKind.TupleElem, value: element });
    }
    return this.ty(element.ty());
  }

  /** Appends the children of `item` to `out`, in the order of Prettier's visitor keys. */
  children(items: Item, out: Pinned<Vec<Item>>): void {
    const kind = items.kind;
    let e: Expr;
    let statement: Stmt;
    let element: TupleElem;
    arm3: {
      arm2: {
        switch (kind.kind) {
          case CursorKindKind.Leaf:
          case CursorKindKind.UnmarkedLeaf:
          case CursorKindKind.JsxText:
          case CursorKindKind.Name:
            return;
          case CursorKindKind.LeafIn: {
            const span = kind.value;
            out.push(leaf(span));
            return;
          }
          case CursorKindKind.Leaves: {
            const { first, second } = kind;
            if (first.equals(second)) {
              // When one name serves as both, Prettier prints the first.
              out.pushAll(leaf(first), unmarkedLeaf(second));
              return;
            }
            const { first: first2, second: second2 } = kind;
            out.pushAll(leaf(first2), leaf(second2));
            return;
          }
          case CursorKindKind.Program:
            for (const stmt of body(this.file).each(Stmt)) {
              out.push(this.statement(stmt));
            }
            return;
          case CursorKindKind.Expr: {
            const e2 = kind.value;
            if (!this.isBabel && e2.isChainRoot()) {
              out.push(new Item(items.span, { kind: CursorKindKind.ChainElement, value: e2 }));
              return;
            }
            e = kind.value;
            break;
          }
          case CursorKindKind.ChainElement:
            e = kind.value;
            break;
          case CursorKindKind.FlattenedOperand:
            e = kind.value;
            break;
          case CursorKindKind.Parenthesized: {
            const { first: e, second: depth } = kind;
            const list = pinned(this.keptParentheses(e));
            let item: Item;
            if (depth < list.length) {
              const span = list.room[depth];
              item = new Item(span, { kind: CursorKindKind.Parenthesized, first: e, second: depth + 1 });
            } else {
              item = new Item(e.span(), { kind: CursorKindKind.Expr, value: e });
            }
            out.push(item);
            return;
          }
          case CursorKindKind.Logical: {
            const { first: e, second: count } = kind;
            this.logicalParts(e, Walk.operandsInRightSide(e).all(), count, out);
            return;
          }
          case CursorKindKind.NonNull: {
            const { first: e, second: inner } = kind;
            this.nonNullParts(e, inner, out);
            return;
          }
          case CursorKindKind.Stmt: {
            const statement2 = kind.value;
            if (statement2.isExported()) {
              const span = Span.new(statement2.spanWithoutExport().start, this.statementEnd(statement2, false));
              const kind = statement2.kind();
              let span2: Span;
              if (kind.kind === StmtKindTag.Class) {
                const class_ = kind.value;
                // A class's decorators can come before the `export`.
                span2 = Walk.withDecorators(span, class_.modifiers());
              } else {
                span2 = span;
              }
              out.push(new Item(span2, { kind: CursorKindKind.Declaration, value: statement2 }));
              return;
            }
            statement = kind.value;
            break arm2;
          }
          case CursorKindKind.Declaration:
            statement = kind.value;
            break arm2;
          case CursorKindKind.Statements: {
            const statements = kind.value;
            for (const statement of statements.each(Stmt)) {
              out.push(this.statement(statement));
            }
            return;
          }
          case CursorKindKind.CatchClause: {
            const statement = kind.value;
            const statementKind = statement.kind();
            if (statementKind.kind === StmtKindTag.Try) {
              const param = statementKind.param;
              const handler = statementKind.handler;
              const item = param !== null ? this.binding(param.pat(), param.ty(), param.bindingSpan()) : null;
              if (item !== null) out.push(item);
              const item2 = handler !== null ? this.statement(handler) : null;
              if (item2 !== null) out.push(item2);
              return;
            }
            return;
          }
          case CursorKindKind.Case: {
            const case_ = kind.value;
            const test = case_.test();
            const item = test !== null ? this.expr(test) : null;
            if (item !== null) out.push(item);
            for (const stmt of case_.body().each(Stmt)) {
              out.push(this.statement(stmt));
            }
            return;
          }
          case CursorKindKind.VarDecl: {
            const declaration = kind.value;
            out.push(this.binding(declaration.pat(), declaration.ty(), declaration.bindingSpan()));
            const init = declaration.init();
            const item = init !== null ? this.expr(init) : null;
            if (item !== null) out.push(item);
            return;
          }
          case CursorKindKind.Func: {
            const { first: func, second: hasName } = kind;
            this.functionParts(func, hasName, out);
            return;
          }
          case CursorKindKind.ClassBody: {
            const class_ = kind.value;
            for (const member of class_.members().each(Member)) {
              out.push(this.member(member));
            }
            return;
          }
          case CursorKindKind.Member: {
            const member = kind.value;
            this.memberParts(member, out);
            return;
          }
          case CursorKindKind.Prop: {
            const prop = kind.value;
            this.propParts(prop, out);
            return;
          }
          case CursorKindKind.ImportAttribute: {
            const prop = kind.value;
            const key = prop.key();
            const item = key !== null ? this.key(key) : null;
            if (item !== null) out.push(item);
            const expr = prop.value();
            const item2 = expr !== null ? this.expr(expr) : null;
            if (item2 !== null) out.push(item2);
            return;
          }
          case CursorKindKind.Decorator:
            out.push(this.expr(kind.value));
            return;
          case CursorKindKind.ParameterProperty: {
            const param = kind.value;
            out.push(this.paramWithoutModifiers(param));
            this.decorators(param.modifiers(), out);
            return;
          }
          case CursorKindKind.ParameterPattern: {
            const param = kind.value;
            const default_ = param.default();
            if (default_ !== null) {
              out.pushAll(this.binding(param.pat(), param.ty(), param.bindingSpan()), this.expr(default_));
            } else {
              out.push(this.pattern(param.pat()));
              const ty = param.ty();
              const item = ty !== null ? this.typeAnnotation(ty) : null;
              if (item !== null) out.push(item);
            }
            // Otherwise the decorators belong to the `TSParameterProperty`.
            if (param.modifiers().every(Modifier, modifier => modifier.decorator() !== null)) {
              this.decorators(param.modifiers(), out);
              return;
            }
            return;
          }
          case CursorKindKind.Binding: {
            const { first: pat, second: ty, third: param } = kind;
            const modifiers = param !== null ? param.modifiers() : null;
            const patKind = pat.kind();
            switch (patKind.kind) {
              case PatKindTag.Missing:
              case PatKindTag.Ident:
                break;
              case PatKindTag.Object: {
                const props = patKind.value;
                // An object pattern's decorators are visited first.
                if (modifiers !== null) this.decorators(modifiers, out);
                for (const it of props.each(PatProp)) {
                  out.push(new Item(it.span(), { kind: CursorKindKind.PatProp, value: it }));
                }
                break;
              }
              case PatKindTag.Array: {
                const elements = patKind.value;
                for (const element of elements.each(PatElem)) {
                  const patternElement = this.patternElement(element);
                  if (patternElement === null) continue;
                  out.push(patternElement);
                }
                break;
              }
            }
            const item = ty !== null ? this.typeAnnotation(ty) : null;
            if (item !== null) out.push(item);
            const modifiers2 = modifiers !== null ? (pat.kind().kind !== PatKindTag.Object ? modifiers : null) : null;
            if (modifiers2 !== null) {
              this.decorators(modifiers2, out);
              return;
            }
            return;
          }
          case CursorKindKind.PatternWithDefault: {
            const { first: pat, second: default_ } = kind;
            out.pushAll(this.pattern(pat), this.expr(default_));
            return;
          }
          case CursorKindKind.RestPattern: {
            const pat = kind.value;
            out.push(this.pattern(pat));
            return;
          }
          case CursorKindKind.PatProp: {
            const prop = kind.value;
            if (prop.isRest()) {
              out.push(this.pattern(prop.value()));
              return;
            }
            const prop2 = kind.value;
            const key = prop2.key();
            const item = key !== null ? this.key(key) : null;
            if (item !== null) out.push(item);
            const default_ = prop2.default();
            out.push(
              default_ !== null
                ? new Item(Span.new(prop2.value().span().start, prop2.span().end), {
                    kind: CursorKindKind.PatternWithDefault,
                    first: prop2.value(),
                    second: default_,
                  })
                : this.pattern(prop2.value()),
            );
            return;
          }
          case CursorKindKind.Type:
            this.typeParts(kind.value, out);
            return;
          case CursorKindKind.TypeAnnotation:
            out.push(this.ty(kind.value));
            return;
          case CursorKindKind.TypeParams: {
            const params = kind.value;
            for (const it of params.each(TypeParam)) {
              out.push(new Item(it.span(), { kind: CursorKindKind.TypeParam, value: it }));
            }
            return;
          }
          case CursorKindKind.TypeArgs: {
            const args = kind.value;
            for (const arg of args.each(TypeNode)) {
              out.push(this.ty(arg));
            }
            return;
          }
          case CursorKindKind.TypeParam: {
            const param = kind.value;
            out.push(leaf(param.getName().span()));
            const constraint = param.constraint();
            const item = constraint !== null ? this.ty(constraint) : null;
            if (item !== null) out.push(item);
            const typeNode = param.default();
            const item2 = typeNode !== null ? this.ty(typeNode) : null;
            if (item2 !== null) out.push(item2);
            return;
          }
          case CursorKindKind.ImportType:
            this.importTypeParts(kind.value, out);
            return;
          case CursorKindKind.TupleElem: {
            const element2 = kind.value;
            if (element2.isRest() && element2.getName() !== null) {
              // `...a: T` is a `TSNamedTupleMember` in a `TSRestType`.
              const name = element2.getName();
              out.push(
                new Item(Span.new(name !== null ? name.span().start : items.span.start, items.span.end), {
                  kind: CursorKindKind.NamedTupleMember,
                  value: element2,
                }),
              );
              return;
            }
            element = kind.value;
            break arm3;
          }
          case CursorKindKind.NamedTupleMember:
            element = kind.value;
            break arm3;
          case CursorKindKind.EntityName: {
            const { first: name, second: count } = kind;
            const item = this.entityName(name, count - 1);
            if (item !== null) out.push(item);
            const ident = name.get(count - 1);
            const item2 = ident !== null ? leaf(ident.span()) : null;
            if (item2 !== null) out.push(item2);
            return;
          }
          case CursorKindKind.ModuleName: {
            const { first: module, second: count } = kind;
            const item = this.moduleName(module, count - 1);
            if (item !== null) out.push(item);
            const module2 = Walk.nestedModule(module, count - 1);
            const item2 = module2 !== null ? leaf(module2.nameSpan()) : null;
            if (item2 !== null) out.push(item2);
            return;
          }
          case CursorKindKind.InterfaceBody: {
            const interface_ = kind.value;
            for (const member of interface_.members().each(Member)) {
              out.push(this.member(member));
            }
            return;
          }
          case CursorKindKind.EnumBody: {
            const declaration = kind.value;
            for (const it of declaration.members().each(EnumMember)) {
              out.push(new Item(it.span(), { kind: CursorKindKind.EnumMember, value: it }));
            }
            return;
          }
          case CursorKindKind.EnumMember: {
            const member = kind.value;
            const key = member.key();
            const item = key !== null ? this.key(key) : null;
            if (item !== null) out.push(item);
            const init = member.init();
            const item2 = init !== null ? this.expr(init) : null;
            if (item2 !== null) out.push(item2);
            return;
          }
          case CursorKindKind.JsxOpening: {
            const jsx = kind.value;
            const jsxTag = this.jsxTag(jsx.tag());
            if (jsxTag !== null) out.push(jsxTag);
            const typeArgs = this.typeArgs(jsx.typeArgs());
            if (typeArgs !== null) out.push(typeArgs);
            for (const it of jsx.attrs().each(Prop)) {
              out.push(new Item(it.span(), { kind: CursorKindKind.Prop, value: it }));
            }
            return;
          }
          case CursorKindKind.JsxClosing: {
            const jsx = kind.value;
            const jsxTag = this.jsxTag(jsx.closeTag());
            if (jsxTag !== null) out.push(jsxTag);
            return;
          }
          case CursorKindKind.JsxContainer:
            out.push(this.expr(kind.value));
            return;
        }
        this.expressionParts(e, out);
        return;
      }
      this.declarationParts(statement, out);
      return;
    }
    const name = element.getName();
    const item = name !== null ? leaf(name.span()) : null;
    if (item !== null) out.push(item);
    out.push(this.ty(element.ty()));
  }

  patternElement(element: PatElem): Item | null {
    const pat = element.pat();
    if (pat === null) return null;
    const isRest = element.isRest();
    const default_ = element.default();
    return isRest
      ? new Item(element.span(), { kind: CursorKindKind.RestPattern, value: pat })
      : !isRest && default_ !== null
        ? new Item(element.span(), { kind: CursorKindKind.PatternWithDefault, first: pat, second: default_ })
        : this.pattern(pat);
  }
}

/** Prettier's `getCursorLocation`. `offset` is the cursor's offset in `file`'s text. */
function locate(file: File, offset: u32): Region {
  const items = locateItems(file, offset);
  if (items[0] !== null && items[1] === null && items[2]) {
    const node = items[0];
    return { kind: RegionKind.Node, value: node.span };
  }
  const [before, after] = items;
  return { kind: RegionKind.Between, before: before !== null ? before.span : null, after: after !== null ? after.span : null };
}

/**
 * Returns `(node, None, true)` if the cursor is in a node without children. Otherwise returns the nodes before and
 * after the cursor, and `false`.
 */
function locateItems(file: File, offset: u32): [Item | null, Item | null, boolean] {
  const walk = new Walk(file, file.isJs);
  const containing = pinned(vecOf([new Item(Span.new(0, file.hir.text.length >>> 0), { kind: CursorKindKind.Program })]));
  // Breadth first, like `getDescendants`, so the last entry is the last of the deepest nodes.
  const children = pinned(new Vec<Item>());
  let at: usize = 0;
  for (;;) {
    if (at >= containing.length) break;
    const item = containing.room[at];
    children.length = 0;
    walk.children(item, children);
    for (const item of children.all()) {
      if (!(item.span.start <= offset && offset <= item.span.end)) continue;
      containing.push(item);
    }
    at++;
  }
  if (containing.length > 0) {
    const last = containing.room[containing.length - 1];
    children.length = 0;
    walk.children(last, children);
    if (children.length === 0) return [last, null, true];
  }
  let before: Item | null = null;
  let after: Item | null = null;
  while (containing.length > 0) {
    const item = containing.pop();
    const hasBefore = before !== null;
    const hasAfter = after !== null;
    children.length = 0;
    walk.children(item, children);
    for (const child of children.all()) {
      const span = child.span;
      if (!hasBefore && span.end <= offset && (before === null || span.end > before.span.end)) before = child;
      if (!hasAfter && span.start >= offset && (after === null || span.start < after.span.start)) after = child;
    }
    if (before !== null && after !== null) break;
  }
  return [before, after, false];
}

/**
 * Used while the document is written to mark where the region starts and ends in it. Prettier's
 * `callPluginPrintFunction` puts `cursor` around a node's printed output, inside its comments.
 *
 * Our nodes aren't ESTree's, so nodes are matched by their start and end offsets. If several match, the printer uses
 * the innermost.
 */
export class CursorRegion implements Value {
  constructor(
    /** Anything that overlaps this span must be written by code paths that call `enter` and `exit`. */
    readonly extent: Span,
    /** The cursor is in this node. */
    readonly node: Extent,
    /** The region starts where this node ends. */
    readonly before: Extent,
    /** The region ends where this node starts. */
    readonly after: Extent,
    /** The region starts where the children of the JSX element at this offset start. */
    public startsWithChildrenOf: u32,
    /** The region ends where the children of the JSX element at this offset end. */
    readonly endsWithChildrenOf: u32,
  ) {}

  static new(offset: u32, given: [Item | null, Item | null, boolean]): Pinned<CursorRegion> {
    const [first, second, isNode] = given;
    const item = second ?? first;
    const extent = Span.new(
      first !== null ? Math.min(first.span.start, offset) : offset,
      item !== null ? Math.max(item.span.end, offset) : offset,
    );
    let node: Extent;
    if (isNode) {
      if (
        first === null ||
        (first !== null &&
          (first.kind.kind === CursorKindKind.UnmarkedLeaf ||
            first.kind.kind === CursorKindKind.JsxText ||
            first.kind.kind === CursorKindKind.FlattenedOperand ||
            first.kind.kind === CursorKindKind.Logical))
      ) {
        node = EXTENT_NOWHERE;
      } else {
        const span = first.span;
        const kind = first.kind;
        const endWithSemicolon =
          kind.kind === CursorKindKind.Stmt || kind.kind === CursorKindKind.Declaration ? kind.value.span().end : span.end;
        node = new Extent(span, endWithSemicolon);
      }
    } else {
      node = EXTENT_NOWHERE;
    }
    let before: Extent;
    if (isNode) {
      before = EXTENT_NOWHERE;
    } else {
      if (
        first === null ||
        (first !== null &&
          (first.kind.kind === CursorKindKind.UnmarkedLeaf ||
            first.kind.kind === CursorKindKind.JsxText ||
            first.kind.kind === CursorKindKind.FlattenedOperand ||
            first.kind.kind === CursorKindKind.Logical))
      ) {
        // The left side of a rebalanced expression has the same operator, so it's flattened too.
        before = EXTENT_NOWHERE;
      } else {
        const span = first.span;
        const kind = first.kind as CursorKind;
        const endWithSemicolon =
          kind.kind === CursorKindKind.Stmt || kind.kind === CursorKindKind.Declaration ? kind.value.span().end : span.end;
        before = new Extent(span, endWithSemicolon);
      }
    }
    let after: Extent;
    if (
      second === null ||
      (second !== null &&
        (second.kind.kind === CursorKindKind.UnmarkedLeaf ||
          second.kind.kind === CursorKindKind.JsxText ||
          second.kind.kind === CursorKindKind.FlattenedOperand ||
          second.kind.kind === CursorKindKind.Logical))
    ) {
      after = EXTENT_NOWHERE;
    } else {
      const span = second.span;
      const kind = second.kind as CursorKind;
      const endWithSemicolon =
        kind.kind === CursorKindKind.Stmt || kind.kind === CursorKindKind.Declaration ? kind.value.span().end : span.end;
      after = new Extent(span, endWithSemicolon);
    }
    const startsWithChildrenOf = first !== null && first.kind.kind === CursorKindKind.JsxText ? first.kind.value : 0xffffffff;
    const element = first !== null && first.kind.kind === CursorKindKind.JsxText ? first.kind.value : 0xffffffff;
    let endsWithChildrenOf: u32;
    if (isNode) {
      // Prettier only looks at the node after the cursor if the node before it isn't text.
      endsWithChildrenOf = element;
    } else if (!isNode && element === 0xffffffff) {
      const x = second !== null && second.kind.kind === CursorKindKind.JsxText ? second.kind.value : 0xffffffff;
      endsWithChildrenOf = x;
    } else {
      endsWithChildrenOf = 0xffffffff;
    }
    return new CursorRegion(extent, node, before, after, startsWithChildrenOf, endsWithChildrenOf);
  }

  isActive(this: Pinned<CursorRegion>): boolean {
    return this.extent.start !== 0xffffffff;
  }

  overlaps(this: Pinned<CursorRegion>, span: Span): boolean {
    "use inline";
    return span.start <= this.extent.end && this.extent.start <= span.end;
  }

  /** Call before writing the node at `span`, after its leading comments. */
  enter(this: Pinned<CursorRegion>, span: Span, f: Pinned<IrFormatterFormatter>): void {
    "use noinline";
    if (span.start === this.node.span.start && this.node.endsAt(span.end)) {
      f.writeElement({ kind: FormatElementKind.Cursor, value: CursorMark.RegionStart });
    }
    if (span.start === this.after.span.start && span.end <= this.after.endWithSemicolon) {
      f.writeElement({ kind: FormatElementKind.Cursor, value: CursorMark.RegionEnd });
    }
  }

  /** Call after writing the node at `span`, before its trailing comments. */
  exit(this: Pinned<CursorRegion>, span: Span, f: Pinned<IrFormatterFormatter>): void {
    "use noinline";
    if (span.start === this.node.span.start && this.node.endsAt(span.end)) {
      f.writeElement({ kind: FormatElementKind.Cursor, value: CursorMark.RegionEnd });
    }
    if (this.before.endsAt(span.end) && span.start >= this.before.span.start) {
      f.writeElement({ kind: FormatElementKind.Cursor, value: CursorMark.RegionStart });
    }
  }
}

/** A node's position. */
class Extent implements Value {
  constructor(
    readonly span: Span,
    /**
     * In Prettier most statements end before their `;`. Here the same statement can also be written with a span that
     * ends after it.
     */
    readonly endWithSemicolon: u32,
  ) {}

  endsAt(end: u32): boolean {
    "use inline";
    return end === this.span.end || end === this.endWithSemicolon;
  }
}

/** Matches no node. */
const EXTENT_NOWHERE: Extent = new Extent(Span.new(0xffffffff, 0xffffffff), 0xffffffff);

export const CURSOR_REGION_NONE: Pinned<CursorRegion> = new CursorRegion(
  EXTENT_NOWHERE.span,
  /* node */ EXTENT_NOWHERE,
  /* before */ EXTENT_NOWHERE,
  /* after */ EXTENT_NOWHERE,
  /* startsWithChildrenOf */ 0xffffffff,
  /* endsWithChildrenOf */ 0xffffffff,
);

/**
 * Calls `write`, which writes the ESTree node at `span`. Use it for a node that isn't written by a handle's
 * `impl Format`, like an interface's body or a template's text.
 */
export function withNodeMarks(span: Span, f: Pinned<IrFormatterFormatter>, write: (a: Pinned<IrFormatterFormatter>) => void): void {
  "use inline";
  withNodeMarksAt(() => span, f, write);
}

/** Like `with_node_marks`, but `span` is only computed if there's a cursor. */
export function withNodeMarksAt(span: () => Span, f: Pinned<IrFormatterFormatter>, write: (a: Pinned<IrFormatterFormatter>) => void): void {
  "use inline";
  if (!f.context.cursor.isActive()) {
    write(f);
    return;
  }
  const cursor = f.context.cursor;
  const span2 = span();
  cursor.enter(span2, f);
  write(f);
  cursor.exit(span2, f);
}

/**
 * Calls `write`, which writes the children of the JSX element starting at `element` on their own lines. Prettier
 * doesn't print an element's text as nodes. If the region starts or ends with text, it uses all of the children
 * instead, provided they're printed on their own lines.
 *
 * With `in_group`, the children are only on their own lines if the enclosing group breaks.
 */
export function withJsxChildrenMarks(
  element: u32,
  inGroup: boolean,
  f: Pinned<IrFormatterFormatter>,
  write: (a: Pinned<IrFormatterFormatter>) => void,
): void {
  if (!f.context.cursor.isActive()) {
    write(f);
    return;
  }
  const cursor = f.context.cursor;
  if (cursor.startsWithChildrenOf === element) {
    const mark = buildersFormatWith(f2 => {
      f2.writeElement({ kind: FormatElementKind.Cursor, value: CursorMark.RegionStart });
    });
    if (inGroup) {
      ifGroupBreaks(mark).fmt(f);
    } else {
      mark.fmt(f);
    }
  }
  write(f);
  if (cursor.endsWithChildrenOf === element) {
    const mark = buildersFormatWith(f2 => {
      f2.writeElement({ kind: FormatElementKind.Cursor, value: CursorMark.RegionEnd });
    });
    if (inGroup) {
      ifGroupBreaks(mark).fmt(f);
    } else {
      mark.fmt(f);
    }
  }
}

/**
 * Call when what was written since the node at `span` is part of that node's output in Prettier, like the `;` after a
 * member.
 */
export function extendNode(span: Span, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  if (f.context.cursor.isActive()) {
    f.context.cursor.exit(span, f);
  }
}

const CURSOR: u32 = 0xffffffff;

/**
 * Appends `text` as UTF-16 code units. With `normalize`, `\r\n` and `\r` become `\n`, as in the text that Prettier
 * parses.
 */
function pushUnits(text: Bytes, normalize: boolean, out: Pinned<Vec<u32>>): void {
  const text2: Cow<Bytes, Pinned<Buf>> = normalize ? crlfAsLf(text) : { kind: CowKind.Borrowed, value: text };
  for (const item of wtf8ToUtf16(cowDeref_U8s(text2)).all()) {
    out.push(item);
  }
}

/** The furthest point reachable on one diagonal of the edit graph with a given number of edits. */
class Path implements Value {
  constructor(
    /** Index of the last consumed unit of the old text, or -1. */
    readonly oldPos: i64,
    /** How many units of the new text had been consumed when the cursor was removed. */
    readonly newUnitsBeforeCursor: i64,
  ) {}

  withOldPos(value: i64): Path {
    "use inline";
    return new Path(value, this.newUnitsBeforeCursor);
  }
}

/**
 * `diffArrays` from jsdiff 9, reduced to what's needed to find how much of `new` comes before the point where the
 * cursor is removed from `old`. Ties between equally short edit scripts are broken the way jsdiff does.
 *
 * Prettier sums the lengths of the added and kept runs before the run of removals that contains the cursor. Removals
 * don't count, so that's the number of units added or kept by the time the cursor is removed.
 */
function unitsBeforeCursor(old: Lasting<u32[]>, new_: Lasting<u32[]>): usize {
  const oldLen = i64(old.length);
  const newLen = i64(new_.length);
  // `bestPath[diagonal]`, stored in the order 0, -1, 1, -2, 2 and so on. It grows with the number of edits.
  const bestPath = pinned(new Vec<Path | null>());
  let first: Path = new Path(-1n, 0n);
  const diagonal: i64 = 0n;
  const start = usizeOf(wrapU64(wrapI64(first.oldPos + 1n)));
  const newStart = usizeOf(wrapU64(wrapI64(wrapI64(first.oldPos - diagonal) + 1n)));
  const oldRest: Lasting<u32[]> = start <= old.length ? subarray(old, start) : [];
  const newRest: Lasting<u32[]> = newStart <= new_.length ? subarray(new_, newStart) : [];
  const count = Math.min(oldRest.length, newRest.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const a = oldRest[i];
    const b = newRest[i];
    if (a !== b) break;
    count2++;
  }
  const count3 = i64(count2);
  first = first.withOldPos(wrapI64(first.oldPos + count3));
  const newPos = wrapI64(first.oldPos - diagonal);
  if (wrapI64(first.oldPos + 1n) >= oldLen && wrapI64(newPos + 1n) >= newLen) return usizeOf(wrapU64(first.newUnitsBeforeCursor));
  bestPath.push(first);
  let minDiagonal: i64 = -0x8000000000000000n;
  let maxDiagonal: i64 = 0x7fffffffffffffffn;
  // Removing all of `old` and adding all of `new` takes `old_len + new_len` edits, so that's the maximum.
  const end = wrapI64(oldLen + newLen) + 1n;
  for (let editLength: i64 = 1n; editLength < end; editLength++) {
    const diagonal = wrapI64(editLength + 1n);
    bestPath.resize(
      (diagonal < 0n ? usizeOf(wrapU64(wrapI64(wrapI64(-2n * diagonal) - 1n))) : usizeOf(wrapU64(wrapI64(2n * diagonal)))) + 1,
      null,
    );
    let diagonal2 = maxI64(minDiagonal, -editLength);
    while (diagonal2 <= minI64(maxDiagonal, editLength)) {
      const diagonal = wrapI64(diagonal2 - 1n);
      const at = diagonal < 0n ? usizeOf(wrapU64(wrapI64(wrapI64(-2n * diagonal) - 1n))) : usizeOf(wrapU64(wrapI64(2n * diagonal)));
      const removePath = bestPath.room[at];
      bestPath.room[at] = null;
      const diagonal3 = wrapI64(diagonal2 + 1n);
      const x = diagonal3 < 0n;
      const addPath =
        bestPath.room[x ? usizeOf(wrapU64(wrapI64(wrapI64(-2n * diagonal3) - 1n))) : usizeOf(wrapU64(wrapI64(2n * diagonal3)))];
      let canAdd: Path | null;
      if (addPath !== null) {
        const x = wrapI64(addPath.oldPos - diagonal2);
        canAdd = x >= 0n && x < newLen ? addPath : null;
      } else {
        canAdd = null;
      }
      const canRemove = removePath !== null && wrapI64(removePath.oldPos + 1n) < oldLen ? removePath : null;
      if (canAdd === null && canRemove === null) {
        const at = diagonal2 < 0n ? usizeOf(wrapU64(wrapI64(wrapI64(-2n * diagonal2) - 1n))) : usizeOf(wrapU64(wrapI64(2n * diagonal2)));
        bestPath.room[at] = null;
        diagonal2 = wrapI64(diagonal2 + 2n);
        continue;
      }
      let path: Path;
      if (canAdd !== null && canRemove === null) {
        path = canAdd;
      } else if (canAdd !== null && canRemove !== null && canRemove.oldPos < canAdd.oldPos) {
        path = canAdd;
      } else {
        if (canRemove === null) unreachable();
        const at = usizeOf(wrapU64(wrapI64(canRemove.oldPos + 1n)));
        path = new Path(
          wrapI64(canRemove.oldPos + 1n),
          at < old.length && old[at] === CURSOR
            ? wrapI64(wrapI64(canRemove.oldPos - wrapI64(diagonal2 - 1n)) + 1n)
            : canRemove.newUnitsBeforeCursor,
        );
      }
      let base: Path = path;
      // `extractCommon`. Returns the index of the last consumed unit of the new text.
      const start = usizeOf(wrapU64(wrapI64(base.oldPos + 1n)));
      const newStart = usizeOf(wrapU64(wrapI64(wrapI64(base.oldPos - diagonal2) + 1n)));
      const oldRest: Lasting<u32[]> = start <= old.length ? subarray(old, start) : [];
      const newRest: Lasting<u32[]> = newStart <= new_.length ? subarray(new_, newStart) : [];
      const count = Math.min(oldRest.length, newRest.length);
      let count2 = 0;
      for (let i = 0; i < count; i++) {
        const a = oldRest[i];
        const b = newRest[i];
        if (a !== b) break;
        count2++;
      }
      const count3 = i64(count2);
      base = base.withOldPos(wrapI64(base.oldPos + count3));
      const newPos = wrapI64(base.oldPos - diagonal2);
      if (wrapI64(base.oldPos + 1n) >= oldLen && wrapI64(newPos + 1n) >= newLen) return usizeOf(wrapU64(base.newUnitsBeforeCursor));
      const at2 = diagonal2 < 0n ? usizeOf(wrapU64(wrapI64(wrapI64(-2n * diagonal2) - 1n))) : usizeOf(wrapU64(wrapI64(2n * diagonal2)));
      bestPath.room[at2] = base;
      if (wrapI64(base.oldPos + 1n) >= oldLen) maxDiagonal = minI64(maxDiagonal, wrapI64(diagonal2 - 1n));
      if (wrapI64(newPos + 1n) >= newLen) minDiagonal = maxI64(minDiagonal, wrapI64(diagonal2 + 1n));
      diagonal2 = wrapI64(diagonal2 + 2n);
    }
  }
  return new_.length;
}

/** The cursor's position in a text. */
class Offset implements Value {
  constructor(
    readonly bytes: u32,
    /** The cursor is between the two UTF-16 code units of the character at `bytes`. */
    readonly isInCharacter: boolean,
  ) {}
}

/**
 * The end of Prettier's `coreFormat`. Returns the cursor's position in `formatted`, in UTF-16 code units.
 *
 * `offset` is its position in `source`. `marks` is where `region` starts and ends in `formatted`, if the printer
 * reached both marks. `names` tells whether the node at the start of `region`, and the one at its end, is a property
 * name.
 */
function resolve(
  source: Bytes,
  offset: Offset,
  region: Region,
  names: [boolean, boolean],
  formatted: Bytes,
  marks: [u32, u32] | null,
): usize {
  const whole = Span.new(0, source.length >>> 0);
  const whole2 = Span.new(0, formatted.length >>> 0);
  let oldSpan: Span;
  let newSpan: Span;
  done: {
    if (marks !== null) {
      const [start, end] = marks;
      if (start < end && end <= formatted.length) {
        // An empty range counts as no marks.
        if (region.kind === RegionKind.Node) {
          oldSpan = region.value;
        } else {
          const { before, after } = region;
          oldSpan = Span.new(before !== null ? before.end : 0, after !== null ? after.start : source.length >>> 0);
        }
        newSpan = Span.new(start, end);
        break done;
      }
    }
    oldSpan = whole;
    newSpan = whole2;
  }
  // Prettier doesn't print a property name as a node if it adds or removes the quotes, so it never records where the
  // name ends up.
  let isNameWithChangedQuotes: boolean;
  if (region.kind === RegionKind.Node) {
    isNameWithChangedQuotes = names[0];
    if (isNameWithChangedQuotes) {
      const old: u32 | null = oldSpan.start;
      const new_: u32 | null = newSpan.start;
      const x: u8 | null = old !== null ? (old < source.length ? source[old] : null) : null;
      const x2: u8 | null = new_ !== null ? (new_ < formatted.length ? formatted[new_] : null) : null;
      isNameWithChangedQuotes = (x !== null && (x === 34 || x === 39)) !== (x2 !== null && (x2 === 34 || x2 === 39));
    }
  } else {
    isNameWithChangedQuotes = names[0];
    if (isNameWithChangedQuotes) {
      const old: u32 | null = oldSpan.start >= 1 ? oldSpan.start - 1 : null;
      const new_: u32 | null = newSpan.start >= 1 ? newSpan.start - 1 : null;
      const x: u8 | null = old !== null ? (old < source.length ? source[old] : null) : null;
      const x2: u8 | null = new_ !== null ? (new_ < formatted.length ? formatted[new_] : null) : null;
      isNameWithChangedQuotes = (x !== null && (x === 34 || x === 39)) !== (x2 !== null && (x2 === 34 || x2 === 39));
    }
    if (!isNameWithChangedQuotes) {
      isNameWithChangedQuotes = names[1];
      if (isNameWithChangedQuotes) {
        const old: u32 | null = oldSpan.end;
        const new_: u32 | null = newSpan.end;
        const x: u8 | null = old !== null ? (old < source.length ? source[old] : null) : null;
        const x2: u8 | null = new_ !== null ? (new_ < formatted.length ? formatted[new_] : null) : null;
        isNameWithChangedQuotes = (x !== null && (x === 34 || x === 39)) !== (x2 !== null && (x2 === 34 || x2 === 39));
      }
    }
  }
  let oldSpan2: Span;
  let newSpan2: Span;
  if (isNameWithChangedQuotes) {
    oldSpan2 = whole;
    newSpan2 = whole2;
  } else {
    oldSpan2 = oldSpan;
    newSpan2 = newSpan;
  }
  const oldText: Bytes =
    oldSpan2.start <= oldSpan2.end && oldSpan2.end <= source.length ? cut(source, oldSpan2.start, oldSpan2.end) : NOTHING;
  const newText =
    newSpan2.start <= newSpan2.end && newSpan2.end <= formatted.length ? cut(formatted, newSpan2.start, newSpan2.end) : NOTHING;
  const newStart = elementLengthUtf8IntoUtf16(newSpan2.start <= formatted.length ? cut(formatted, 0, newSpan2.start) : NOTHING);
  const cursor = Math.min(Math.max(offset.bytes - oldSpan2.start, 0), oldText.length);
  const beforeCursor = cut(oldText, 0, cursor);
  const afterCursor = cut(oldText, cursor);
  // Prettier diffs against the text it parsed, where every line break is `\n`.
  const oldUnits = pinned(roomy<u32>(oldText.length + 1));
  pushUnits(beforeCursor, true, oldUnits);
  const unitsBefore = oldUnits.length + bitOf(offset.isInCharacter);
  pushUnits(afterCursor, true, oldUnits);
  const unitsBefore2 = Math.min(unitsBefore, oldUnits.length);
  const newUnits = pinned(roomy<u32>(newText.length));
  pushUnits(newText, false, newUnits);
  if (isSameList(oldUnits.all(), newUnits.all(), (x, y) => x === y)) return newStart + unitsBefore2;
  oldUnits.insert(unitsBefore2, CURSOR);
  return newStart + unitsBeforeCursor(oldUnits.all(), newUnits.all());
}

/**
 * Converts `options.cursor_offset`, which counts UTF-16 code units, to a byte offset in `source`. As in Prettier's
 * `normalizeInputAndOptions`, returns `None` if it's outside the text. A byte order mark isn't part of the text.
 */
function offsetIn(source: Bytes, options: Pinned<FormatOptions>): Offset | null {
  const units = options.cursorOffset;
  if (units === null) return null;
  if (units > elementLengthUtf8IntoUtf16(source) || (units === 0 && startsWithText(source, "\xef\xbb\xbf"))) return null;
  const offset = wtf8OffsetOfUtf16Index(source, units);
  if (offset > source.length) return null;
  const isInCharacter = elementLengthUtf8IntoUtf16(cut(source, 0, offset)) < units;
  // Once `\r\n` has become `\n`, an offset between the two ends up after it.
  let isInLineBreak: boolean = offset > 0;
  if (isInLineBreak) {
    const from = offset - 1;
    const to = offset + 1;
    isInLineBreak = from <= to && to <= source.length && isText(cut(source, from, to), "\r\n");
  }
  return new Offset((offset + bitOf(isInLineBreak)) >>> 0, isInCharacter);
}

/**
 * Appends `file`'s formatted text to `out`. Returns the cursor's new position, relative to the appended text and in
 * UTF-16 code units, like `options.cursor_offset`. Returns `None` if the option isn't set or is outside the text, or
 * if the text is blank.
 */
export function formatWithCursor(file: File, options: Pinned<FormatOptions>, scratch: Pinned<Scratch>, out: Pinned<Buf>): u32 | null {
  return formatWith(file, options, scratch, out, false, formatFile);
}

/**
 * Like `format_with_cursor`, for the document that `write` writes. This is Prettier's `coreFormat`.
 *
 * `is_aligned` is its `addAlignmentSize > 0`: the output is trimmed at both ends and then terminated with a line
 * break.
 */
export function formatWith(
  file: File,
  options: Pinned<FormatOptions>,
  scratch: Pinned<Scratch>,
  out: Pinned<Buf>,
  isAligned: boolean,
  write: (a: File, b: Pinned<IrFormatterFormatter>) => void,
): u32 | null {
  const source = file.hir.text;
  const sourceOffsetIn = offsetIn(source, options);
  const offset = sourceOffsetIn !== null && trimJsWhitespace(source).length !== 0 ? sourceOffsetIn : null;
  const items: [Item | null, Item | null, boolean] | null = offset !== null ? locateItems(file, offset.bytes) : null;
  const cursor = offset !== null && items !== null ? CursorRegion.new(offset.bytes, items) : CURSOR_REGION_NONE;
  const start = out.length;
  const format = formatWithMarks(file, options, cursor, scratch, out, write);
  let first: u32 | null = format[0];
  let second: u32 | null = format[1];
  // Without a node on one side, the region extends to that end of the document.
  if (items !== null && items[0] === null && items[1] !== null) {
    first = 0;
  } else if (items !== null && items[0] !== null && items[1] === null && !items[2]) {
    second = (out.length - start) >>> 0;
  }
  if (isAligned) {
    const printed = start <= out.length ? cut(out.room, start, out.length) : NOTHING;
    const leading = printed.length - trimAsciiStart(printed).length;
    const end = Math.max(trimAsciiEnd(printed).length, leading);
    const next: u32 | null = second !== null ? (Math.min(Math.max(second, leading >>> 0), end >>> 0) - (leading >>> 0)) >>> 0 : null;
    first = first !== null ? (Math.min(Math.max(first, leading >>> 0), end >>> 0) - (leading >>> 0)) >>> 0 : null;
    second = next;
    out.truncate(start + end);
    out.cut(start, start + leading);
    out.add(lineEndingAsBytes(lineEndingResolve(options.lineEnding, source)));
  }
  if (offset === null) return null;
  const formatted: Bytes = start <= out.length ? cut(out.room, start, out.length) : NOTHING;
  const names: [boolean, boolean] =
    items !== null
      ? [items[0] !== null && items[0].kind.kind === CursorKindKind.Name, items[1] !== null && items[1].kind.kind === CursorKindKind.Name]
      : [false, false];
  const region = locate(file, offset.bytes);
  return resolve(source, offset, region, names, formatted, first !== null && second !== null ? [first, second] : null) >>> 0;
}

/** Returns `options.cursor_offset` as a byte offset in `source`, for a language whose tree is searched elsewhere. */
export function cursorOffsetInBytes(source: Bytes, options: Pinned<FormatOptions>): u32 | null {
  "use inline";
  const offset = offsetIn(source, options);
  return offset !== null ? offset.bytes : null;
}

/**
 * Returns the position in `formatted` of the cursor that's at `offset` in `source`. `marks` is where `region` starts
 * and ends in `formatted`, if the printer reached both marks.
 */
export function cursorInRegion(source: Bytes, offset: u32, region: Region, formatted: Bytes, marks: [u32, u32] | null): u32 {
  // Once an HTML text node is printed, its span ends before its trailing whitespace. Prettier doesn't check whether
  // the cursor is still inside a node that was printed unchanged.
  if (region.kind === RegionKind.Node && marks !== null) {
    const span = region.value;
    const [start, end] = marks;
    if (
      offset > span.end &&
      start < end &&
      span.start <= span.end &&
      span.end <= source.length &&
      start <= end &&
      end <= formatted.length
    ) {
      const old = cut(source, span.start, span.end);
      const new_ = cut(formatted, start, end);
      if (isSame(old, new_)) {
        const upToCursor = span.start <= offset && offset <= source.length ? cut(source, span.start, offset) : NOTHING;
        return (
          (elementLengthUtf8IntoUtf16(start <= formatted.length ? cut(formatted, 0, start) : NOTHING) +
            elementLengthUtf8IntoUtf16(upToCursor)) >>>
          0
        );
      }
    }
  }
  const offset2 = new Offset(offset, false);
  return resolve(source, offset2, region, [false, false], formatted, marks) >>> 0;
}

/**
 * Returns the cursor's new position by diffing all of `source` against all of `formatted`. That's Prettier's fallback
 * when it hasn't recorded where the part around the cursor ends up. Used for the languages whose trees aren't searched
 * here.
 */
export function cursorInFormattedText(source: Bytes, options: Pinned<FormatOptions>, formatted: Bytes): u32 | null {
  const offset = offsetIn(source, options);
  if (!(offset !== null && trimJsWhitespace(source).length !== 0)) return null;
  const everything: Region = { kind: RegionKind.Between, before: null, after: null };
  return resolve(source, offset, everything, [false, false], formatted, null) >>> 0;
}
