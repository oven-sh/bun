"use on demand";
"use among threads";
import { Buf, concat, oneByte, orderOfBytes, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, cut, endsWithText, isSame, isText, kept, startsWithText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { numberFract } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { jsStringToNumber } from "../../../bun-core/fmt.ts";
import { type EnumMember, type Key, KeyKindTag, type Member, type Prop } from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectArray, objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import type { NoMagicNumbers as RulesNoMagicNumbersNoMagicNumbers } from "../../typescript/rules/no-magic-numbers.ts";
import { isSpecificId, isSpecificMemberAccess } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";
import {
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_COMPUTED_NAME,
  FLAGS_LITERAL_NAME,
  FLAGS_READONLY,
  MemberKind,
  PropKind,
  UnOp,
  VarKind,
} from "../../../sema/hir.ts";
import { type Json, JsonKind } from "../../../sema/json.ts";

/** Disallow magic numbers. */
export class NoMagicNumbers implements Value {
  constructor(readonly value: Pinned<Checker>) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-magic-numbers", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return CHECKER_ON.copy();
  }

  static new(options: Lasting<Json[]>): NoMagicNumbers {
    return new NoMagicNumbers(Checker.new(options, false));
  }

  narrow(file: File): On {
    return this.value.narrow(file);
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoMagicNumbers>>): void {
    "use inline";
    this.value.expr(e, cx);
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<NoMagicNumbers>>): void {
    this.value.ty(ty, cx);
  }

  onPat(pattern: Pat, cx: Pinned<Cx<NoMagicNumbers>>): void {
    this.value.pat(pattern, cx);
  }

  onMember(member: Member, cx: Pinned<Cx<NoMagicNumbers>>): void {
    this.value.member(member, cx);
  }

  onProp(property: Prop, cx: Pinned<Cx<NoMagicNumbers>>): void {
    this.value.prop(property, cx);
  }

  onEnumMember(member: EnumMember, cx: Pinned<Cx<NoMagicNumbers>>): void {
    this.value.enumMember(member, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const USE_CONST: Message = Message.new("useConst", "Number constants declarations must use 'const'.");
const NO_MAGIC: Message = Message.new("noMagic", "No magic number: {{raw}}.");

/** The specification's maximum array length. */
const MAX_ARRAY_LENGTH: number = 4294967295;

const enum ValueKind {
  Number,
  /** `digits` are decimal, without leading zeros. Zero is never negative. */
  BigInt,
}
type NoMagicNumbersValue =
  | { readonly kind: ValueKind.Number; readonly value: number }
  | { readonly kind: ValueKind.BigInt; readonly isNegative: boolean; readonly digits: Bytes };

function valueNegated(self: NoMagicNumbersValue): NoMagicNumbersValue {
  if (self.kind === ValueKind.Number) return { kind: ValueKind.Number, value: -self.value };
  const { isNegative, digits } = self;
  return { kind: ValueKind.BigInt, isNegative: !isNegative && !isText(digits, "0"), digits };
}

/** True if it coerces to an array element's name: `"0"`, `"1"`, .. `"4294967294"`. */
function valueIsArrayIndex(self: NoMagicNumbersValue): boolean {
  if (self.kind === ValueKind.Number) {
    const value = self.value;
    return numberFract(+value) === 0 && value >= 0 && value < MAX_ARRAY_LENGTH;
  }
  const { isNegative, digits } = self;
  return !isNegative && (digits.length < 10 || (digits.length === 10 && orderOfBytes(digits, letters("4294967295")) < 0));
}

/** The parent of ESLint's `fullNumberNode`, which is the literal with its sign. */
const enum ParentKindTag {
  /** The `init` of a `VariableDeclarator`. */
  Declarator,
  /** The `right` of an `AssignmentPattern`. */
  DefaultValue,
  /** The `value` or `key` of a `PropertyDefinition`. */
  ClassField,
  EnumMember,
  /** A `TSLiteralType`. */
  LiteralType,
  /** The second argument of `parseInt()` or `Number.parseInt()`. */
  ParseIntRadix,
  Jsx,
  /** The `property` of a `MemberExpression`. */
  Index,
  /** A `Property` of an object literal or an object pattern. */
  Property,
  /** An `AssignmentExpression`. */
  Assignment,
  Other,
}
type ParentKind =
  | { readonly kind: ParentKindTag.Declarator; readonly value: VarDecl }
  | { readonly kind: ParentKindTag.DefaultValue }
  | { readonly kind: ParentKindTag.ClassField; readonly isValue: boolean; readonly isReadonly: boolean }
  | { readonly kind: ParentKindTag.EnumMember }
  | { readonly kind: ParentKindTag.LiteralType; readonly value: TypeNode }
  | { readonly kind: ParentKindTag.ParseIntRadix }
  | { readonly kind: ParentKindTag.Jsx }
  | { readonly kind: ParentKindTag.Index }
  | { readonly kind: ParentKindTag.Property }
  | { readonly kind: ParentKindTag.Assignment; readonly isToIdentifier: boolean }
  | { readonly kind: ParentKindTag.Other };

function noMagicNumbersIsNumber(key: Key): boolean {
  "use inline";
  const kind = key.kind;
  if (kind.kind === KeyKindTag.Number || kind.kind === KeyKindTag.ComputedNumber) return true;
  return false;
}

class Literal implements Value {
  constructor(
    /** Including the sign. */
    readonly full: Span,
    /** Without the sign. */
    readonly unsigned: Span,
    public sign: u8 | null,
    readonly value: NoMagicNumbersValue,
    /** The number without the sign, if it's an expression. */
    readonly number: Expr | null,
  ) {}
}

function isJsx(node: Node): boolean {
  "use inline";
  if (node.kind === NodeKind.Expr && node.value.tag() === ExprTag.Jsx) return true;
  return false;
}

function parentKindOfMember(member: Member, isValue: boolean): ParentKind {
  const flags = member.flags();
  const isPropertyDefinition =
    member.kind() === MemberKind.Property && (flags & (FLAGS_ACCESSOR | FLAGS_ABSTRACT)) === 0 && !member.isSignature();
  if (isPropertyDefinition) return { kind: ParentKindTag.ClassField, isValue, isReadonly: (flags & FLAGS_READONLY) !== 0 };
  return { kind: ParentKindTag.Other };
}

/** `parent` is `full`'s parent. */
function parentKindOfExpr(full: Expr, parent: Node): ParentKind {
  let parent2: Expr;
  matched: {
    switch (parent.kind) {
      case NodeKind.Expr:
        parent2 = parent.value;
        break matched;
      case NodeKind.VarDecl: {
        const declarator = parent.value;
        return { kind: ParentKindTag.Declarator, value: declarator };
      }
      case NodeKind.Param:
      case NodeKind.PatElem:
        return { kind: ParentKindTag.DefaultValue };
      case NodeKind.PatProp: {
        const property = parent.value;
        if (property.default()?.eq2(full) === true) return { kind: ParentKindTag.DefaultValue };
        return { kind: ParentKindTag.Property };
      }
      case NodeKind.Member: {
        const member = parent.value;
        return parentKindOfMember(member, member.init()?.eq2(full) === true);
      }
      case NodeKind.EnumMember:
        return { kind: ParentKindTag.EnumMember };
      case NodeKind.Prop: {
        const property = parent.value;
        if (isJsx(property.parent())) return { kind: ParentKindTag.Jsx };
        const parentProperty = parent.value;
        if (parentProperty.kind() !== PropKind.Spread) return { kind: ParentKindTag.Property };
        break;
      }
    }
    return { kind: ParentKindTag.Other };
  }
  switch (parent2.tag()) {
    case ExprTag.Jsx:
      return { kind: ParentKindTag.Jsx };
    case ExprTag.Spread:
      if (isJsx(parent2.parent())) return { kind: ParentKindTag.Jsx };
      break;
    case ExprTag.Assign: {
      const assignOp = parent2.assignOp();
      if (assignOp !== undefined && assignOp === null && isAssignmentTarget(parent2)) return { kind: ParentKindTag.DefaultValue };
      const left = parent2.left();
      return { kind: ParentKindTag.Assignment, isToIdentifier: left !== null && left.tag() === ExprTag.Ident };
    }
    case ExprTag.Index:
      if (parent2.index()?.eq2(full) === true) return { kind: ParentKindTag.Index };
      break;
    case ExprTag.Call: {
      const call = parent2.asCall();
      if (call !== null) {
        const args = call.args().get(1, Expr);
        if (
          args !== null &&
          args.eq2(full) &&
          (isSpecificId(call.callee(), "parseInt") || isSpecificMemberAccess(call.callee(), "Number", "parseInt"))
        ) {
          return { kind: ParentKindTag.ParseIntRadix };
        }
      }
      break;
    }
  }
  return { kind: ParentKindTag.Other };
}

/**
 * Walks up from a type through the unions it's a constituent of, and through intersections with
 * `throughIntersections`. Returns the parent of the outermost one.
 */
function parentOfUnions(ty: TypeNode, throughIntersections: boolean): Node {
  let parent = ty.parent();
  for (;;) {
    if (parent.kind !== NodeKind.Type) break;
    const outer = parent.value;
    if (!(outer.tag() === TypeTag.Union || (throughIntersections && outer.tag() === TypeTag.Intersection))) break;
    parent = outer.parent();
  }
  return parent;
}

function isTypeAlias(node: Node): boolean {
  if (node.kind === NodeKind.Stmt) {
    const statement = node.value;
    if (statement.tag() === StmtTag.TypeAlias) return true;
  }
  return false;
}

/** ESLint's `isTSNumericLiteralType`. */
function isNumericLiteralType(ty: TypeNode): boolean {
  return isTypeAlias(parentOfUnions(ty, false));
}

/** typescript-eslint's `isTSNumericLiteralType`, which only looks through one union. */
function isNumericLiteralTypeInOneUnion(ty: TypeNode): boolean {
  const parent = ty.parent();
  if (parent.kind === NodeKind.Type) {
    const outer = parent.value;
    return outer.tag() === TypeTag.Union && isTypeAlias(outer.parent());
  }
  return isTypeAlias(parent);
}

/** `isAncestorTSIndexedAccessType` in both tools. */
function isInIndexedAccessType(ty: TypeNode): boolean {
  const parent = parentOfUnions(ty, true);
  if (parent.kind === NodeKind.Type) {
    const outer = parent.value;
    if (outer.tag() === TypeTag.IndexedAccess) return true;
  }
  return false;
}

/** The rule, plus what typescript-eslint's rule of the same name adds to it. */
export class Checker implements Value {
  constructor(
    readonly detectObjects: boolean,
    readonly enforceConst: boolean,
    readonly ignore: Inline<Pinned<Vec<number>>>,
    /** For each: whether it's negative, and its decimal digits. */
    readonly ignoreBigints: Inline<Pinned<Vec<[boolean, Bytes]>>>,
    readonly ignoreArrayIndexes: boolean,
    readonly ignoreDefaultValues: boolean,
    readonly ignoreClassFieldInitialValues: boolean,
    readonly ignoreEnums: boolean,
    readonly ignoreNumericLiteralTypes: boolean,
    readonly ignoreReadonlyClassProperties: boolean,
    readonly ignoreTypeIndexes: boolean,
    readonly isTypescriptEslint: boolean,
  ) {}

  static new(options: Lasting<Json[]>, isTypescriptEslint: boolean): Checker {
    const object = optionsObject(options, 0);
    const ignore = pinned(new Vec<number>());
    const ignoreBigints = pinned(new Vec<[boolean, Bytes]>());
    for (const item of objectArray(object, "ignore")) {
      if (item.kind === JsonKind.Number) {
        ignore.push(item.value);
      } else if (item.kind === JsonKind.String) {
        const text = item.value;
        const digits2 = stripSuffix(text.bytes(), "n") ?? text.bytes();
        let isNegative: boolean;
        let digits: Bytes;
        if (digits2.length >= 1 && digits2[0] === ch("-")) {
          const digits3 = cut(digits2, 1);
          isNegative = true;
          digits = digits3;
        } else if (digits2.length >= 1 && digits2[0] === ch("+")) {
          const digits3 = cut(digits2, 1);
          isNegative = false;
          digits = digits3;
        } else {
          isNegative = false;
          digits = digits2;
        }
        ignoreBigints.push([isNegative && !isText(digits, "0"), kept(digits)]);
      }
    }
    return new Checker(
      objectBoolOr(object, "detectObjects", false),
      /* enforceConst */ objectBoolOr(object, "enforceConst", false),
      ignore.moved(),
      ignoreBigints.moved(),
      /* ignoreArrayIndexes */ objectBoolOr(object, "ignoreArrayIndexes", false),
      /* ignoreDefaultValues */ objectBoolOr(object, "ignoreDefaultValues", false),
      /* ignoreClassFieldInitialValues */ objectBoolOr(object, "ignoreClassFieldInitialValues", false),
      /* ignoreEnums */ objectBoolOr(object, "ignoreEnums", false),
      /* ignoreNumericLiteralTypes */ objectBoolOr(object, "ignoreNumericLiteralTypes", false),
      /* ignoreReadonlyClassProperties */ objectBoolOr(object, "ignoreReadonlyClassProperties", false),
      /* ignoreTypeIndexes */ objectBoolOr(object, "ignoreTypeIndexes", false),
      isTypescriptEslint,
    );
  }

  narrow(this: Pinned<Checker>, file: File): On {
    let on: Pinned<On> = On.new()
      .withExprs([ExprTag.Number, ExprTag.BigInt])
      .withTypes([TypeTag.NumberLit, TypeTag.BigIntLit])
      .getMembers()
      .enumMembers();
    // Otherwise nothing in a `Property` is reported, except by oxlint, where a pattern's property isn't a
    // `Property`.
    if (this.detectObjects || file.language.isOxlint) on = on.props().withPats([PatTag.Object]);
    return on.copy();
  }

  expr(this: Pinned<Checker>, e: Expr, cx: Pinned<Cx<NoMagicNumbers>>): void {
    "use inline";
    const parent = e.parent();
    // Positions where no number is reported.
    const isAllowed =
      parent.kind === NodeKind.VarDecl
        ? !this.enforceConst
        : parent.kind === NodeKind.Prop
          ? !this.detectObjects && parent.value.kind() !== PropKind.Spread
          : false;
    if (!isAllowed) this.checkExpr(e, parent, cx);
  }

  exprNoMagicNumbers(this: Pinned<Checker>, e: Expr, cx: Pinned<Cx<RulesNoMagicNumbersNoMagicNumbers>>): void {
    "use inline";
    const parent = e.parent();
    // Positions where no number is reported.
    const isAllowed =
      parent.kind === NodeKind.VarDecl
        ? !this.enforceConst
        : parent.kind === NodeKind.Prop
          ? !this.detectObjects && parent.value.kind() !== PropKind.Spread
          : false;
    if (!isAllowed) this.checkExprNoMagicNumbers(e, parent, cx);
  }

  ty(this: Pinned<Checker>, ty: TypeNode, cx: Pinned<Cx<NoMagicNumbers>>): void {
    this.checkType(ty, cx);
  }

  tyNoMagicNumbers(this: Pinned<Checker>, ty: TypeNode, cx: Pinned<Cx<RulesNoMagicNumbersNoMagicNumbers>>): void {
    this.checkTypeNoMagicNumbers(ty, cx);
  }

  member(this: Pinned<Checker>, member: Member, cx: Pinned<Cx<NoMagicNumbers>>): void {
    if ((member.flags() & (FLAGS_LITERAL_NAME | FLAGS_COMPUTED_NAME)) !== 0) {
      this.checkKey(member.key(), parentKindOfMember(member, false), cx);
    }
  }

  memberNoMagicNumbers(this: Pinned<Checker>, member: Member, cx: Pinned<Cx<RulesNoMagicNumbersNoMagicNumbers>>): void {
    if ((member.flags() & (FLAGS_LITERAL_NAME | FLAGS_COMPUTED_NAME)) !== 0) {
      this.checkKeyNoMagicNumbers(member.key(), parentKindOfMember(member, false), cx);
    }
  }

  enumMember(this: Pinned<Checker>, member: EnumMember, cx: Pinned<Cx<NoMagicNumbers>>): void {
    this.checkKey(member.key(), { kind: ParentKindTag.EnumMember }, cx);
  }

  enumMemberNoMagicNumbers(this: Pinned<Checker>, member: EnumMember, cx: Pinned<Cx<RulesNoMagicNumbersNoMagicNumbers>>): void {
    this.checkKeyNoMagicNumbers(member.key(), { kind: ParentKindTag.EnumMember }, cx);
  }

  prop(this: Pinned<Checker>, property: Prop, cx: Pinned<Cx<NoMagicNumbers>>): void {
    const key = property.key();
    if (property.isJsxAttribute() || !(key !== null && noMagicNumbersIsNumber(key))) return;
    let isOxlint = cx.base.file.language.isOxlint;
    if (isOxlint) {
      const parent = property.parent();
      isOxlint = parent.kind === NodeKind.Expr && parent.value.isAssignmentTarget();
    }
    const parentKind: ParentKind = isOxlint ? { kind: ParentKindTag.Other } : { kind: ParentKindTag.Property };
    this.checkKey(key, parentKind, cx);
  }

  propNoMagicNumbers(this: Pinned<Checker>, property: Prop, cx: Pinned<Cx<RulesNoMagicNumbersNoMagicNumbers>>): void {
    const key = property.key();
    if (property.isJsxAttribute() || !(key !== null && noMagicNumbersIsNumber(key))) return;
    let isOxlint = cx.base.file.language.isOxlint;
    if (isOxlint) {
      const parent = property.parent();
      isOxlint = parent.kind === NodeKind.Expr && parent.value.isAssignmentTarget();
    }
    const parentKind: ParentKind = isOxlint ? { kind: ParentKindTag.Other } : { kind: ParentKindTag.Property };
    this.checkKeyNoMagicNumbers(key, parentKind, cx);
  }

  pat(this: Pinned<Checker>, pattern: Pat, cx: Pinned<Cx<NoMagicNumbers>>): void {
    const parentKind: ParentKind = cx.base.file.language.isOxlint ? { kind: ParentKindTag.Other } : { kind: ParentKindTag.Property };
    const kind = pattern.kind();
    if (kind.kind === PatKindTag.Object) {
      const properties = kind.value;
      for (const property of properties.each(PatProp)) this.checkKey(property.key(), parentKind, cx);
    }
  }

  patNoMagicNumbers(this: Pinned<Checker>, pattern: Pat, cx: Pinned<Cx<RulesNoMagicNumbersNoMagicNumbers>>): void {
    const parentKind: ParentKind = cx.base.file.language.isOxlint ? { kind: ParentKindTag.Other } : { kind: ParentKindTag.Property };
    const kind = pattern.kind();
    if (kind.kind === PatKindTag.Object) {
      const properties = kind.value;
      for (const property of properties.each(PatProp)) this.checkKeyNoMagicNumbers(property.key(), parentKind, cx);
    }
  }

  isIgnoredValue(this: Pinned<Checker>, value: NoMagicNumbersValue): boolean {
    if (value.kind === ValueKind.Number) {
      const value2 = value.value;
      return this.ignore.all().some(other => other === value2);
    }
    const { isNegative, digits } = value;
    return this.ignoreBigints.all().some(x => x[0] === isNegative && isSame(x[1], digits));
  }

  /** `parent` is `e`'s parent. */
  checkExpr(this: Pinned<Checker>, e: Expr, parent: Node, cx: Pinned<Cx<NoMagicNumbers>>): void {
    "use noinline";
    const value = e.asNumber();
    let value2: NoMagicNumbersValue;
    if (value !== null) {
      value2 = { kind: ValueKind.Number, value };
    } else {
      const digits = e.asBigint();
      if (digits !== null) value2 = { kind: ValueKind.BigInt, isNegative: false, digits: digits.bytes() };
      else return;
    }
    const isOxlint = cx.base.file.language.isOxlint;
    const it = nodeAsExpr(parent);
    const expr: [Expr, UnOp | null] | null = it !== null ? [it, it.unaryOp()] : null;
    let full: Expr;
    let sign: u8 | null;
    let value3: NoMagicNumbersValue;
    let parent2: Node;
    if (expr !== null && isOxlint && e.isParenthesized()) {
      // For oxc the operand is the parentheses.
      full = e;
      sign = null;
      value3 = value2;
      parent2 = parent;
    } else if (expr !== null && expr[1] !== null && expr[1] === UnOp.Minus) {
      const exprFull = expr[0];
      // oxlint also reports all of `void 0`, `+1` and `~1`, but prints only the number.
      full = exprFull;
      sign = ch("-");
      value3 = valueNegated(value2);
      parent2 = exprFull.parent();
    } else {
      done3: {
        if (
          expr !== null &&
          expr[1] !== null &&
          (expr[1] === UnOp.Plus ||
            expr[1] === UnOp.BitNot ||
            expr[1] === UnOp.Not ||
            expr[1] === UnOp.Typeof ||
            expr[1] === UnOp.Void ||
            expr[1] === UnOp.Delete)
        ) {
          const exprFull = expr[0];
          if (isOxlint) {
            full = exprFull;
            sign = null;
            value3 = value2;
            parent2 = exprFull.parent();
            break done3;
          }
        }
        if (expr !== null && expr[1] !== null && expr[1] === UnOp.Plus) {
          const exprFull = expr[0];
          full = exprFull;
          sign = ch("+");
          value3 = value2;
          parent2 = exprFull.parent();
        } else {
          full = e;
          sign = null;
          value3 = value2;
          parent2 = parent;
        }
      }
    }
    if (this.isIgnoredValue(value3)) return;
    const literal = pinned(new Literal(full.span(), /* unsigned */ e.span(), sign, value3, /* number */ e));
    this.check(literal, parentKindOfExpr(full, parent2), cx);
  }

  /** `parent` is `e`'s parent. */
  checkExprNoMagicNumbers(this: Pinned<Checker>, e: Expr, parent: Node, cx: Pinned<Cx<RulesNoMagicNumbersNoMagicNumbers>>): void {
    "use noinline";
    const value = e.asNumber();
    let value2: NoMagicNumbersValue;
    if (value !== null) {
      value2 = { kind: ValueKind.Number, value };
    } else {
      const digits = e.asBigint();
      if (digits !== null) value2 = { kind: ValueKind.BigInt, isNegative: false, digits: digits.bytes() };
      else return;
    }
    const isOxlint = cx.base.file.language.isOxlint;
    const it = nodeAsExpr(parent);
    const expr: [Expr, UnOp | null] | null = it !== null ? [it, it.unaryOp()] : null;
    let full: Expr;
    let sign: u8 | null;
    let value3: NoMagicNumbersValue;
    let parent2: Node;
    if (expr !== null && isOxlint && e.isParenthesized()) {
      // For oxc the operand is the parentheses.
      full = e;
      sign = null;
      value3 = value2;
      parent2 = parent;
    } else if (expr !== null && expr[1] !== null && expr[1] === UnOp.Minus) {
      const exprFull = expr[0];
      // oxlint also reports all of `void 0`, `+1` and `~1`, but prints only the number.
      full = exprFull;
      sign = ch("-");
      value3 = valueNegated(value2);
      parent2 = exprFull.parent();
    } else {
      done3: {
        if (
          expr !== null &&
          expr[1] !== null &&
          (expr[1] === UnOp.Plus ||
            expr[1] === UnOp.BitNot ||
            expr[1] === UnOp.Not ||
            expr[1] === UnOp.Typeof ||
            expr[1] === UnOp.Void ||
            expr[1] === UnOp.Delete)
        ) {
          const exprFull = expr[0];
          if (isOxlint) {
            full = exprFull;
            sign = null;
            value3 = value2;
            parent2 = exprFull.parent();
            break done3;
          }
        }
        if (expr !== null && expr[1] !== null && expr[1] === UnOp.Plus) {
          const exprFull = expr[0];
          full = exprFull;
          sign = ch("+");
          value3 = value2;
          parent2 = exprFull.parent();
        } else {
          full = e;
          sign = null;
          value3 = value2;
          parent2 = parent;
        }
      }
    }
    if (this.isIgnoredValue(value3)) return;
    const literal = pinned(new Literal(full.span(), /* unsigned */ e.span(), sign, value3, /* number */ e));
    this.checkNoMagicNumbers(literal, parentKindOfExpr(full, parent2), cx);
  }

  checkType(this: Pinned<Checker>, ty: TypeNode, cx: Pinned<Cx<NoMagicNumbers>>): void {
    const kind = ty.kind();
    let value: NoMagicNumbersValue;
    if (kind.kind === TypeKindTag.NumberLit) {
      value = { kind: ValueKind.Number, value: kind.value };
    } else if (kind.kind === TypeKindTag.BigIntLit) {
      const text = kind.text;
      value = { kind: ValueKind.BigInt, isNegative: kind.negative && !isText(text.bytes(), "0"), digits: text.bytes() };
    } else {
      return;
    }
    if (this.isIgnoredValue(value)) return;
    const full = ty.span();
    const isSigned = startsWithText(ty.text(), "-");
    const literal = pinned(
      new Literal(
        full,
        /* unsigned */ isSigned ? Span.new(skipTrivia(cx.base.file.hir.text, (full.start + 1) >>> 0), full.end) : full,
        isSigned ? ch("-") : null,
        value,
        /* number */ null,
      ),
    );
    this.check(literal, { kind: ParentKindTag.LiteralType, value: ty }, cx);
  }

  checkTypeNoMagicNumbers(this: Pinned<Checker>, ty: TypeNode, cx: Pinned<Cx<RulesNoMagicNumbersNoMagicNumbers>>): void {
    const kind = ty.kind();
    let value: NoMagicNumbersValue;
    if (kind.kind === TypeKindTag.NumberLit) {
      value = { kind: ValueKind.Number, value: kind.value };
    } else if (kind.kind === TypeKindTag.BigIntLit) {
      const text = kind.text;
      value = { kind: ValueKind.BigInt, isNegative: kind.negative && !isText(text.bytes(), "0"), digits: text.bytes() };
    } else {
      return;
    }
    if (this.isIgnoredValue(value)) return;
    const full = ty.span();
    const isSigned = startsWithText(ty.text(), "-");
    const literal = pinned(
      new Literal(
        full,
        /* unsigned */ isSigned ? Span.new(skipTrivia(cx.base.file.hir.text, (full.start + 1) >>> 0), full.end) : full,
        isSigned ? ch("-") : null,
        value,
        /* number */ null,
      ),
    );
    this.checkNoMagicNumbers(literal, { kind: ParentKindTag.LiteralType, value: ty }, cx);
  }

  checkKey(this: Pinned<Checker>, key: Key | null, parentKind: ParentKind, cx: Pinned<Cx<NoMagicNumbers>>): void {
    "use noinline";
    if (key === null) return;
    const kind = key.kind;
    if (!(kind.kind === KeyKindTag.Number || kind.kind === KeyKindTag.ComputedNumber)) return;
    const name = kind.value;
    const span = key.innerSpan(cx.base.file);
    const ends = endsWithText(slice(cx.base.file, span), "n");
    const value: NoMagicNumbersValue = ends
      ? { kind: ValueKind.BigInt, isNegative: false, digits: name.bytes() }
      : { kind: ValueKind.Number, value: jsStringToNumber(name.bytes()) };
    if (this.isIgnoredValue(value)) return;
    const literal = pinned(new Literal(/* full */ span, /* unsigned */ span, /* sign */ null, value, /* number */ null));
    this.check(literal, parentKind, cx);
  }

  checkKeyNoMagicNumbers(
    this: Pinned<Checker>,
    key: Key | null,
    parentKind: ParentKind,
    cx: Pinned<Cx<RulesNoMagicNumbersNoMagicNumbers>>,
  ): void {
    "use noinline";
    if (key === null) return;
    const kind = key.kind;
    if (!(kind.kind === KeyKindTag.Number || kind.kind === KeyKindTag.ComputedNumber)) return;
    const name = kind.value;
    const span = key.innerSpan(cx.base.file);
    const ends = endsWithText(slice(cx.base.file, span), "n");
    const value: NoMagicNumbersValue = ends
      ? { kind: ValueKind.BigInt, isNegative: false, digits: name.bytes() }
      : { kind: ValueKind.Number, value: jsStringToNumber(name.bytes()) };
    if (this.isIgnoredValue(value)) return;
    const literal = pinned(new Literal(/* full */ span, /* unsigned */ span, /* sign */ null, value, /* number */ null));
    this.checkNoMagicNumbers(literal, parentKind, cx);
  }

  /** `literal` isn't an ignored value. */
  check(this: Pinned<Checker>, literal: Pinned<Literal>, parentKind: ParentKind, cx: Pinned<Cx<NoMagicNumbers>>): void {
    if (this.isTypescriptEslint) {
      // If the number is in a position covered by one of typescript-eslint's added options, whether that option
      // allows it.
      let isAllowed: boolean | null;
      switch (parentKind.kind) {
        case ParentKindTag.EnumMember:
          isAllowed = this.ignoreEnums;
          break;
        case ParentKindTag.LiteralType:
          if (isNumericLiteralTypeInOneUnion(parentKind.value)) {
            isAllowed = this.ignoreNumericLiteralTypes;
            break;
          }
          if (isInIndexedAccessType(parentKind.value)) {
            isAllowed = this.ignoreTypeIndexes;
            break;
          }
          isAllowed = null;
          break;
        case ParentKindTag.ClassField:
          if (parentKind.isReadonly) {
            isAllowed = this.ignoreReadonlyClassProperties;
            break;
          }
          isAllowed = null;
          break;
        default:
          isAllowed = null;
      }
      if (isAllowed !== null && isAllowed) return;
      if (isAllowed !== null && !isAllowed && literal.sign === ch("+")) {
        // Here a `+` isn't part of the report.
        reportMagic(literal.unsigned, null, literal, cx);
        return;
      }
      if (isAllowed !== null && !isAllowed) {
        reportMagic(literal.full, literal.sign, literal, cx);
        return;
      }
    }
    let isIgnored: boolean;
    switch (parentKind.kind) {
      case ParentKindTag.DefaultValue:
        isIgnored = this.ignoreDefaultValues;
        break;
      case ParentKindTag.ClassField: {
        const { isValue, isReadonly } = parentKind;
        isIgnored = (this.ignoreClassFieldInitialValues && isValue) || (this.ignoreReadonlyClassProperties && isReadonly);
        break;
      }
      case ParentKindTag.EnumMember:
        isIgnored = this.ignoreEnums;
        break;
      case ParentKindTag.LiteralType: {
        const ty = parentKind.value;
        isIgnored = (this.ignoreNumericLiteralTypes && isNumericLiteralType(ty)) || (this.ignoreTypeIndexes && isInIndexedAccessType(ty));
        break;
      }
      case ParentKindTag.ParseIntRadix:
      case ParentKindTag.Jsx:
        isIgnored = true;
        break;
      case ParentKindTag.Index:
        isIgnored = this.ignoreArrayIndexes && valueIsArrayIndex(literal.value);
        break;
      case ParentKindTag.Property:
        isIgnored = !this.detectObjects;
        break;
      case ParentKindTag.Assignment:
        if (!parentKind.isToIdentifier) {
          isIgnored = !this.detectObjects;
          break;
        }
        if (parentKind.isToIdentifier as boolean) {
          isIgnored = false;
          break;
        }
        unreachable();
      case ParentKindTag.Declarator:
      case ParentKindTag.Other:
        isIgnored = false;
        break;
    }
    if (isIgnored) return;
    if (parentKind.kind === ParentKindTag.Declarator) {
      const declarator = parentKind.value;
      if (this.enforceConst && declarator.varKind() !== VarKind.Const) {
        cx.report(literal.full, USE_CONST).drop();
        return;
      }
      return;
    }
    reportMagic(literal.full, literal.sign, literal, cx);
  }

  /** `literal` isn't an ignored value. */
  checkNoMagicNumbers(
    this: Pinned<Checker>,
    literal: Pinned<Literal>,
    parentKind: ParentKind,
    cx: Pinned<Cx<RulesNoMagicNumbersNoMagicNumbers>>,
  ): void {
    if (this.isTypescriptEslint) {
      // If the number is in a position covered by one of typescript-eslint's added options, whether that option
      // allows it.
      let isAllowed: boolean | null;
      switch (parentKind.kind) {
        case ParentKindTag.EnumMember:
          isAllowed = this.ignoreEnums;
          break;
        case ParentKindTag.LiteralType:
          if (isNumericLiteralTypeInOneUnion(parentKind.value)) {
            isAllowed = this.ignoreNumericLiteralTypes;
            break;
          }
          if (isInIndexedAccessType(parentKind.value)) {
            isAllowed = this.ignoreTypeIndexes;
            break;
          }
          isAllowed = null;
          break;
        case ParentKindTag.ClassField:
          if (parentKind.isReadonly) {
            isAllowed = this.ignoreReadonlyClassProperties;
            break;
          }
          isAllowed = null;
          break;
        default:
          isAllowed = null;
      }
      if (isAllowed !== null && isAllowed) return;
      if (isAllowed !== null && !isAllowed && literal.sign === ch("+")) {
        reportMagic(literal.unsigned, null, literal, cx);
        return;
      }
      if (isAllowed !== null && !isAllowed) {
        // Here a `+` isn't part of the report.
        reportMagic(literal.full, literal.sign, literal, cx);
        return;
      }
    }
    let isIgnored: boolean;
    switch (parentKind.kind) {
      case ParentKindTag.DefaultValue:
        isIgnored = this.ignoreDefaultValues;
        break;
      case ParentKindTag.ClassField: {
        const { isValue, isReadonly } = parentKind;
        isIgnored = (this.ignoreClassFieldInitialValues && isValue) || (this.ignoreReadonlyClassProperties && isReadonly);
        break;
      }
      case ParentKindTag.EnumMember:
        isIgnored = this.ignoreEnums;
        break;
      case ParentKindTag.LiteralType: {
        const ty = parentKind.value;
        isIgnored = (this.ignoreNumericLiteralTypes && isNumericLiteralType(ty)) || (this.ignoreTypeIndexes && isInIndexedAccessType(ty));
        break;
      }
      case ParentKindTag.ParseIntRadix:
      case ParentKindTag.Jsx:
        isIgnored = true;
        break;
      case ParentKindTag.Index:
        isIgnored = this.ignoreArrayIndexes && valueIsArrayIndex(literal.value);
        break;
      case ParentKindTag.Property:
        isIgnored = !this.detectObjects;
        break;
      case ParentKindTag.Assignment:
        if (!parentKind.isToIdentifier) {
          isIgnored = !this.detectObjects;
          break;
        }
        if (parentKind.isToIdentifier as boolean) {
          isIgnored = false;
          break;
        }
        unreachable();
      case ParentKindTag.Declarator:
      case ParentKindTag.Other:
        isIgnored = false;
        break;
    }
    if (isIgnored) return;
    if (parentKind.kind === ParentKindTag.Declarator) {
      const declarator = parentKind.value;
      if (this.enforceConst && declarator.varKind() !== VarKind.Const) {
        cx.report(literal.full, USE_CONST).drop();
        return;
      }
      return;
    }
    reportMagic(literal.full, literal.sign, literal, cx);
  }
}

/**
 * ESTree has a `Literal` for a number in an expression, in a type and in a property name. Here only the first is
 * an expression. A rule that uses this calls the methods below, each from its own method of the same name.
 */
export const CHECKER_ON: Pinned<On> = On.new()
  .withExprs([ExprTag.Number, ExprTag.BigInt])
  .withTypes([TypeTag.NumberLit, TypeTag.BigIntLit])
  .getMembers()
  .enumMembers()
  .props()
  .withPats([PatTag.Object]);

function reportMagic<R>(at: Span, sign: u8 | null, literal: Pinned<Literal>, cx: Pinned<Cx<R>>): void {
  const unsigned = literal.unsigned;
  const raw: Cow<Bytes, Pinned<Buf>> = sign !== null && (at.start + 1) >>> 0 === unsigned.start && at.end === unsigned.end
    ? { kind: CowKind.Borrowed, value: slice(cx.base.file, at) }
    : sign !== null
      ? { kind: CowKind.Owned, value: pinned(concat(oneByte(sign), slice(cx.base.file, unsigned))) }
      : { kind: CowKind.Borrowed, value: slice(cx.base.file, unsigned) };
  // oxlint's rule is called with the number.
  const number = literal.number;
  const report =
    number !== null && at.equals(unsigned)
      ? pinned(cx.report(number, NO_MAGIC))
      : number !== null
        ? pinned(cx.report(at, NO_MAGIC).calledWith(number))
        : pinned(cx.report(at, NO_MAGIC));
  report.data("raw", raw).drop();
}
