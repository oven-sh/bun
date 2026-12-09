"use on demand";
"use among threads";
import { endsWithText, isSame, startsWithText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type Func, type Key, Member, Param, TypeParam } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Iter, type List, endOfTokenBefore, ident, slice } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { nodeSpan } from "../../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { TupleElem, TypeKindTag, TypeNode, TypeTag, getValueOfTypeKind } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { TokenKind, type TokensToken, tokenAfter, tokensAfter, tokensBefore2, tokensBetween, tokensIn } from "../../tokens/index.ts";
import { IdMap } from "../../types/id-set.ts";
import { isIntrinsicErrorType } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { equalTokens, equalTokens_TyTypeNodeTyTypeNode } from "../../utils/ast-utils.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { TYPE_FLAGS_UNDEFINED } from "../../../sema/check/services/vocabulary.ts";
import { FnKind, type Name } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Disallow duplicate constituents of union or intersection types. */
export class NoDuplicateTypeConstituents implements Value {
  constructor(
    readonly ignoreIntersections: boolean,
    readonly ignoreUnions: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-duplicate-type-constituents", Kind.Suggestion)
      .withFixable(Fixable.Code)
      .withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withTypes([TypeTag.Intersection, TypeTag.Union]);
  }

  checkDuplicate(node: TypeNode, cx: Pinned<Cx<NoDuplicateTypeConstituents>>): void {
    const kind = node.kind();
    if (!(kind.kind === TypeKindTag.Union || kind.kind === TypeKindTag.Intersection)) return;
    const types = kind.value;
    const tag = node.tag();
    const parent = node.parent();
    if (parent.kind === NodeKind.Type && parent.value.tag() === tag) return;
    // tsgolint only checks for the question token, and only a constructor has parameter properties.
    let isOptionalParameterType = tag === TypeTag.Union;
    if (isOptionalParameterType) {
      done: {
        if (parent.kind === NodeKind.Param) {
          const param = parent.value;
          let isOptional = param.isOptional();
          if (isOptional) {
            if (cx.base.file.language.isOxlint) {
              isOptional = !(param.isParameterProperty() && isSomeAnd(param.func(), func => func.kind() === FnKind.Constructor));
            } else {
              const it =
                param.pat().tag() === PatTag.Ident &&
                !param.isRest() &&
                !param.isParameterProperty() &&
                param.default() === null &&
                isSomeAnd(param.func(), func => func.kind() !== FnKind.IndexSignature);
              isOptional = it;
            }
          }
          if (isOptional) {
            isOptionalParameterType = true;
            break done;
          }
        }
        isOptionalParameterType = false;
      }
    }
    const constituents = pinned(
      new Constituents(
        tag,
        isOptionalParameterType,
        /* uniqueConstituents */ new Vec<TypeNode>(),
        /* cachedTypeMap */ IdMap.default<Type, TypeNode>(() => HashMap.default2<u32, TypeNode, typeof ManualsOfU32>(ManualsOfU32)),
      ),
    );
    for (const ty of types.each(TypeNode)) constituents.checkDuplicateRecursively(ty, cx);
  }

  static new(options: Lasting<Json[]>): NoDuplicateTypeConstituents {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoDuplicateTypeConstituents(
      objectBoolOr(options2, "ignoreIntersections", false),
      objectBoolOr(options2, "ignoreUnions", false),
    );
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new();
    if (!this.ignoreIntersections) on = on.withTypes([TypeTag.Intersection]);
    if (!this.ignoreUnions) on = on.withTypes([TypeTag.Union]);
    return on.copy();
  }

  onTy(node: TypeNode, cx: Pinned<Cx<NoDuplicateTypeConstituents>>): void {
    this.checkDuplicate(node, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const DUPLICATE: Message = Message.new("duplicate", "{{type}} type constituent is duplicated with {{previous}}.");

const UNNECESSARY: Message = Message.new("unnecessary", "Explicit undefined is unnecessary on an optional parameter.");

function allSame<U>(a: Lasting<U[]>, b: Lasting<U[]>, isSame: (a: U, b: U) => boolean): boolean {
  for (;;) {
    const left = a;
    if (left.length > 0) a = subarray(left, 1);
    const leftA = left.length > 0 ? left[0] : null;
    const left2 = b;
    if (left2.length > 0) b = subarray(left2, 1);
    if (leftA === null && left2.length === 0) return true;
    if (leftA !== null && left2.length > 0) {
      const b = left2[0];
      if (isSame(leftA, b)) continue;
    }
    return false;
  }
}

function allSame2<T_, U extends { next(more: TClass): T_ | null; copy(): U }, TClass extends { fromRaw(file: File, id: u32): T_ }>(
  a: U,
  b: U,
  isSame: (a: T_, b: T_) => boolean,
  classOfT: TClass,
): boolean {
  const a2 = pinned(a.copy());
  const b2 = pinned(b.copy());
  for (;;) {
    const a = a2.next(classOfT);
    const b = b2.next(classOfT);
    if (a === null && b === null) return true;
    if (!(a !== null && b !== null && isSame(a, b))) return false;
  }
}

/** For parts that are rarely written in two ways: true if they're the same apart from whitespace and comments. */
function isSameSource(file: File, a: Span, b: Span): boolean {
  return isSame(slice(file, a), slice(file, b)) || equalTokens(file, a, b);
}

function isSameName(a: Ident, b: Ident): boolean {
  return a.name.eq2(b.name);
}

function isSameTypeParam(a: TypeParam, b: TypeParam): boolean {
  if (!(isSameName(a.getName(), b.getName()) && a.flags() === b.flags())) return false;
  const constraint = a.constraint();
  const all: Lasting<TypeNode[]> = constraint !== null ? [constraint] : [];
  const constraint2 = b.constraint();
  const typeNodes: Lasting<TypeNode[]> = constraint2 !== null ? [constraint2] : [];
  const list = pinned(vecOf(all));
  const list3 = pinned(vecOf(typeNodes));
  if (!allSame(list.all(), list3.all(), isSameAstNode)) return false;
  const typeNode = a.default();
  const all2: Lasting<TypeNode[]> = typeNode !== null ? [typeNode] : [];
  const typeNode2 = b.default();
  const typeNodes2: Lasting<TypeNode[]> = typeNode2 !== null ? [typeNode2] : [];
  const list2 = pinned(vecOf(all2));
  const list4 = pinned(vecOf(typeNodes2));
  return allSame(list2.all(), list4.all(), isSameAstNode);
}

function isSameExpr(a: Expr, b: Expr): boolean {
  "use inline";
  return isSameSource(a.file, a.span(), b.span());
}

function isSameKey(file: File, a: Key | null, b: Key | null): boolean {
  "use inline";
  if (a === null && b === null) return true;
  if (a !== null && b !== null) return isSameSource(file, a.span(file), b.span(file));
  return false;
}

function isSamePatProp(a: PatProp, b: PatProp): boolean {
  if (!(
    a.isRest() === b.isRest() &&
    a.isShorthand() === b.isShorthand() &&
    isSameKey(a.file, a.key(), b.key()) &&
    isSamePat(a.value(), b.value())
  ))
    return false;
  const expr = a.default();
  const all: Lasting<Expr[]> = expr !== null ? [expr] : [];
  const expr2 = b.default();
  const exprs: Lasting<Expr[]> = expr2 !== null ? [expr2] : [];
  const list = pinned(vecOf(all));
  const list2 = pinned(vecOf(exprs));
  return allSame(list.all(), list2.all(), isSameExpr);
}

function isSamePatElem(a: PatElem, b: PatElem): boolean {
  if (a.isRest() !== b.isRest()) return false;
  const pat = a.pat();
  const all: Lasting<Pat[]> = pat !== null ? [pat] : [];
  const pat2 = b.pat();
  const pats: Lasting<Pat[]> = pat2 !== null ? [pat2] : [];
  const list = pinned(vecOf(all));
  const list3 = pinned(vecOf(pats));
  if (!allSame(list.all(), list3.all(), isSamePat)) return false;
  const expr = a.default();
  const all2: Lasting<Expr[]> = expr !== null ? [expr] : [];
  const expr2 = b.default();
  const exprs: Lasting<Expr[]> = expr2 !== null ? [expr2] : [];
  const list2 = pinned(vecOf(all2));
  const list4 = pinned(vecOf(exprs));
  return allSame(list2.all(), list4.all(), isSameExpr);
}

function isSamePat(a: Pat, b: Pat): boolean {
  const kind = a.kind();
  const kind2 = b.kind();
  if (kind.kind === PatKindTag.Missing && kind2.kind === PatKindTag.Missing) return true;
  if (kind.kind === PatKindTag.Ident && kind2.kind === PatKindTag.Ident) return kind.value.eq2(kind2.value);
  if (kind.kind === PatKindTag.Object && kind2.kind === PatKindTag.Object) {
    const a = kind.value;
    const b = kind2.value;
    return allSame2(pinned(a.iter()), pinned(b.iter()), isSamePatProp, PatProp);
  }
  if (kind.kind === PatKindTag.Array && kind2.kind === PatKindTag.Array) {
    const a = kind.value;
    const b = kind2.value;
    return allSame2(pinned(a.iter()), pinned(b.iter()), isSamePatElem, PatElem);
  }
  return false;
}

function isSameParam(a: Param, b: Param): boolean {
  if (!(a.flags() === b.flags() && isSamePat(a.pat(), b.pat()))) return false;
  const ty = a.ty();
  const all: Lasting<TypeNode[]> = ty !== null ? [ty] : [];
  const ty2 = b.ty();
  const typeNodes: Lasting<TypeNode[]> = ty2 !== null ? [ty2] : [];
  const list = pinned(vecOf(all));
  const list3 = pinned(vecOf(typeNodes));
  if (!allSame(list.all(), list3.all(), isSameAstNode)) return false;
  const expr = a.default();
  const all2: Lasting<Expr[]> = expr !== null ? [expr] : [];
  const expr2 = b.default();
  const exprs: Lasting<Expr[]> = expr2 !== null ? [expr2] : [];
  const list2 = pinned(vecOf(all2));
  const list4 = pinned(vecOf(exprs));
  return allSame(list2.all(), list4.all(), isSameExpr);
}

function isSameFunc(a: Func, b: Func): boolean {
  if (!(
    a.kind() === b.kind() &&
    a.flags() === b.flags() &&
    allSame2(pinned(a.typeParams().iter()), pinned(b.typeParams().iter()), isSameTypeParam, TypeParam)
  ))
    return false;
  const thisParam = a.thisParam();
  const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const iterator: Pinned<Iter<Param>> = a.params().intoIter();
  const thisParam2 = b.thisParam();
  const params: Lasting<Param[]> = thisParam2 !== null ? [thisParam2] : [];
  const iterator2: Pinned<Iter<Param>> = b.params().intoIter();
  const vec = pinned(new Vec<Param>());
  vec.add(all);
  for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) vec.push(next);
  const vec2 = pinned(new Vec<Param>());
  vec2.add(params);
  for (let next: Param | null = iterator2.next(Param); next !== null; next = iterator2.next(Param)) vec2.push(next);
  if (!allSame(vec.all(), vec2.all(), isSameParam)) return false;
  const returnType = a.returnType();
  const all2: Lasting<TypeNode[]> = returnType !== null ? [returnType] : [];
  const returnType2 = b.returnType();
  const typeNodes: Lasting<TypeNode[]> = returnType2 !== null ? [returnType2] : [];
  const list = pinned(vecOf(all2));
  const list2 = pinned(vecOf(typeNodes));
  return allSame(list.all(), list2.all(), isSameAstNode);
}

function isSameMember(a: Member, b: Member): boolean {
  if (!(a.kind() === b.kind() && a.flags() === b.flags() && isSameKey(a.file, a.key(), b.key()))) return false;
  const ty = a.ty();
  const all: Lasting<TypeNode[]> = ty !== null ? [ty] : [];
  const ty2 = b.ty();
  const typeNodes: Lasting<TypeNode[]> = ty2 !== null ? [ty2] : [];
  const list = pinned(vecOf(all));
  const list3 = pinned(vecOf(typeNodes));
  if (!allSame(list.all(), list3.all(), isSameAstNode)) return false;
  const func = a.func();
  const all2: Lasting<Func[]> = func !== null ? [func] : [];
  const func2 = b.func();
  const funcs: Lasting<Func[]> = func2 !== null ? [func2] : [];
  const list2 = pinned(vecOf(all2));
  const list4 = pinned(vecOf(funcs));
  return allSame(list2.all(), list4.all(), isSameFunc);
}

function isSameTupleElem(a: TupleElem, b: TupleElem): boolean {
  let holds: boolean = a.isOptional() === b.isOptional() && a.isRest() === b.isRest();
  if (holds) {
    const name = a.getName();
    const all: Lasting<Ident[]> = name !== null ? [name] : [];
    const name2 = b.getName();
    const idents: Lasting<Ident[]> = name2 !== null ? [name2] : [];
    const list = pinned(vecOf(all));
    const list2 = pinned(vecOf(idents));
    holds = allSame(list.all(), list2.all(), isSameName);
  }
  return holds && isSameAstNode(a.ty(), b.ty());
}

/**
 * Upstream's `isSameAstNode`: true if the two are written the same apart from whitespace, comments, parentheses and
 * separators.
 */
function isSameAstNode(a: TypeNode, b: TypeNode): boolean {
  if (!isSafeToRecurse(init())) return false;
  // `T[][]` is as deep as it is long.
  for (;;) {
    if (a.tag() !== b.tag()) return false;
    if (isSame(a.text(), b.text())) return true;
    const kind = a.kind();
    const kind2 = b.kind();
    if (
      (kind.kind === TypeKindTag.Array && kind2.kind === TypeKindTag.Array) ||
      (kind.kind === TypeKindTag.Keyof && kind2.kind === TypeKindTag.Keyof) ||
      (kind.kind === TypeKindTag.Readonly && kind2.kind === TypeKindTag.Readonly)
    ) {
      const operandA = getValueOfTypeKind(kind);
      const operandB = getValueOfTypeKind(kind2);
      a = operandA;
      b = operandB;
    } else {
      break;
    }
  }
  const kind = a.kind();
  const kind2 = b.kind();
  let a2: List<TypeNode>;
  let b2: List<TypeNode>;
  arm2: {
    arm: {
      switch (kind.kind) {
        case TypeKindTag.Ref:
          if (kind2.kind === TypeKindTag.Ref) {
            const { name, args } = kind;
            const { name: otherName, args: otherArgs } = kind2;
            const file = name.file;
            const [from, to]: [usize, usize] = name.names.range();
            const names: Lasting<Name[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
            const otherNameFile = otherName.file;
            const [from2, to2]: [usize, usize] = otherName.names.range();
            const names2: Lasting<Name[]> =
              from2 <= to2 && to2 <= otherNameFile.hir.names.length ? subarray(otherNameFile.hir.names, from2, to2) : [];
            const all = mappedList<Name, Ident>(names, item => ident(file, item.text, item.pos()));
            const list = mappedList<Name, Ident>(names2, item => ident(otherNameFile, item.text, item.pos()));
            return (
              allSame(all.all(), list.all(), isSameName) && allSame2(pinned(args.iter()), pinned(otherArgs.iter()), isSameAstNode, TypeNode)
            );
          }
          break;
        case TypeKindTag.Union:
          if (kind2.kind === TypeKindTag.Union) {
            const a = kind.value;
            const b = kind2.value;
            a2 = a;
            b2 = b;
            break arm;
          }
          break;
        case TypeKindTag.Intersection:
          if (kind2.kind === TypeKindTag.Intersection) {
            const a = kind.value;
            const b = kind2.value;
            a2 = a;
            b2 = b;
            break arm;
          }
          break;
        case TypeKindTag.Tuple:
          if (kind2.kind === TypeKindTag.Tuple) {
            const a = kind.value;
            const b = kind2.value;
            return allSame2(pinned(a.iter()), pinned(b.iter()), isSameTupleElem, TupleElem);
          }
          break;
        case TypeKindTag.Fn:
          if (kind2.kind === TypeKindTag.Fn) return isSameFunc(kind.value, kind2.value);
          break;
        case TypeKindTag.Object:
          if (kind2.kind === TypeKindTag.Object) {
            const a = kind.value;
            const b = kind2.value;
            return allSame2(pinned(a.iter()), pinned(b.iter()), isSameMember, Member);
          }
          break;
        case TypeKindTag.Cond:
          if (kind2.kind === TypeKindTag.Cond) {
            const { check_, extends_, yes, no } = kind;
            const { check_: otherCheck, extends_: otherExtends, yes: otherYes, no: otherNo } = kind2;
            const all: Lasting<TypeNode[]> = [check_, extends_, yes, no];
            const typeNodes: Lasting<TypeNode[]> = [otherCheck, otherExtends, otherYes, otherNo];
            const list = pinned(vecOf(all));
            const list2 = pinned(vecOf(typeNodes));
            return allSame(list.all(), list2.all(), isSameAstNode);
          }
          break;
        case TypeKindTag.Infer:
          if (kind2.kind === TypeKindTag.Infer) return isSameTypeParam(kind.value, kind2.value);
          break;
        case TypeKindTag.Mapped:
          if (kind2.kind === TypeKindTag.Mapped) {
            const a = kind.value;
            const b = kind2.value;
            if (!(
              isSameTypeParam(a.param(), b.param()) &&
              a.readonly() === b.readonly() &&
              a.optional() === b.optional() &&
              a.isReadonlyWithPlus() === b.isReadonlyWithPlus() &&
              a.isOptionalWithPlus() === b.isOptionalWithPlus()
            ))
              return false;
            const nameType = a.nameType();
            const all: Lasting<TypeNode[]> = nameType !== null ? [nameType] : [];
            const nameType2 = b.nameType();
            const typeNodes: Lasting<TypeNode[]> = nameType2 !== null ? [nameType2] : [];
            const list = pinned(vecOf(all));
            const list3 = pinned(vecOf(typeNodes));
            if (!allSame(list.all(), list3.all(), isSameAstNode)) return false;
            const ty = a.ty();
            const all2: Lasting<TypeNode[]> = ty !== null ? [ty] : [];
            const ty2 = b.ty();
            const typeNodes2: Lasting<TypeNode[]> = ty2 !== null ? [ty2] : [];
            const list2 = pinned(vecOf(all2));
            const list4 = pinned(vecOf(typeNodes2));
            return allSame(list2.all(), list4.all(), isSameAstNode);
          }
          break;
        case TypeKindTag.IndexedAccess:
          if (kind2.kind === TypeKindTag.IndexedAccess) {
            const { obj, index } = kind;
            const { obj: otherObj, index: otherIndex } = kind2;
            return isSameAstNode(obj, otherObj) && isSameAstNode(index, otherIndex);
          }
          break;
        case TypeKindTag.Predicate:
          if (kind2.kind === TypeKindTag.Predicate) {
            const param = kind.param;
            const ty = kind.ty;
            const asserts = kind.asserts;
            const otherParam = kind2.param;
            const otherTy = kind2.ty;
            const otherAsserts = kind2.asserts;
            if (!(param.eq2(otherParam) && asserts === otherAsserts)) return false;
            const all: Lasting<TypeNode[]> = ty !== null ? [ty] : [];
            const typeNodes: Lasting<TypeNode[]> = otherTy !== null ? [otherTy] : [];
            const list = pinned(vecOf(all));
            const list2 = pinned(vecOf(typeNodes));
            return allSame(list.all(), list2.all(), isSameAstNode);
          }
          break;
        case TypeKindTag.Template:
        case TypeKindTag.Typeof:
        case TypeKindTag.Import:
          break arm2;
      }
      // Keywords and literals, which are only the same if their text is.
      return false;
    }
    return allSame2(pinned(a2.iter()), pinned(b2.iter()), isSameAstNode, TypeNode);
  }
  return equalTokens_TyTypeNodeTyTypeNode(a.file, a, b);
}

/**
 * `isSameAstNode` of a constituent and a later one. A type that contains the later one can't be the same. Without
 * this check, every ancestor of a deeply nested type would be compared with it to the end.
 */
function isRepeatedBy(earlier: TypeNode, later: TypeNode): boolean {
  return !earlier.span().contains(later.span()) && isSameAstNode(earlier, later);
}

/**
 * True if tsgolint's scanner sees no `|` or `&` in `beforeConstituent`, which runs from the start of the union or
 * intersection to a constituent. The scanner treats the `}` that ends a template type's substitution as a plain brace,
 * so the `` ` `` that ends the template starts a string that runs to the next `` ` ``.
 */
function isSeparatorBeforeUnseen(file: File, beforeConstituent: Span): boolean {
  let isInString: boolean = false;
  const iterator = pinned(tokensIn(file, beforeConstituent));
  for (let token = iterator.next(); token !== null; token = iterator.next()) {
    const kind = token.raw.kind;
    if (kind === TokenKind.Template) {
      const text = token.text();
      isInString = endsWithText(text, "`") && startsWithText(text, "`") === isInString;
    } else if (kind === TokenKind.Punctuator && !isInString && (token.is("|") || token.is("&"))) {
      return false;
    }
  }
  return true;
}

/** `previous` is for [`DUPLICATE`]: `Union` or `Intersection`, and the constituent that's repeated. */
function noDuplicateTypeConstituentsReport(
  cx: Pinned<Cx<NoDuplicateTypeConstituents>>,
  message: Message,
  constituentNode: TypeNode,
  previous: [string, TypeNode] | null,
): void {
  const file = cx.base.file;
  const parent = nodeSpan(constituentNode.parent());
  // The `|` or `&` and the parentheses around the constituent are removed with it. tsgolint's constituent is the
  // parenthesized type, which is removed whole, including comments and line breaks inside its parentheses.
  const isOxlint = cx.base.file.language.isOxlint;
  const removed = pinned(new Vec<Span>(64));
  removed.push(isOxlint ? constituentNode.outerSpan() : constituentNode.span());
  // tsgolint removes the `|` or `&` after the constituent if its scanner sees none before it.
  const outer = constituentNode.outerSpan();
  const isBeforeUnseen =
    isOxlint &&
    isSeparatorBeforeUnseen(file, Span.new(parent.start, outer.start)) &&
    isSomeAnd(tokenAfter(file, outer), token => (token.is("&") || token.is("|")) && parent.contains(token.spannedSpan()));
  let beforeUnionOrIntersectionToken: TokensToken | null;
  if (isBeforeUnseen) {
    beforeUnionOrIntersectionToken = null;
  } else {
    const iterator = pinned(tokensBefore2(file, constituentNode));
    let afterUnionOrIntersectionToken: TokensToken | null = null;
    for (let token = iterator.next(); token !== null; token = iterator.next()) {
      if (token.raw.start < parent.start) break;
      if ((token.is("&") || token.is("|")) && parent.contains(token.spannedSpan())) {
        afterUnionOrIntersectionToken = token;
        break;
      }
    }
    beforeUnionOrIntersectionToken = afterUnionOrIntersectionToken;
  }
  let bracketBeforeTokens: Lasting<TokensToken[]>;
  let bracketAfterTokens: Lasting<TokensToken[]>;
  if (beforeUnionOrIntersectionToken !== null) {
    removed.push(beforeUnionOrIntersectionToken.span());
    const bracketBeforeTokens2 = pinned(tokensBetween(file, beforeUnionOrIntersectionToken, constituentNode));
    const count = bracketBeforeTokens2.sizeHint()[0];
    const iterator = pinned(bracketBeforeTokens2.copy());
    const iterator2 = pinned(tokensAfter(file, constituentNode));
    const all = pinned(new Vec<TokensToken>());
    let count2 = 0;
    while (count2 < count) {
      const token = iterator.next();
      if (token === null) break;
      count2++;
      all.push(token);
    }
    bracketBeforeTokens = all.all();
    const vec = pinned(new Vec<TokensToken>());
    let count3 = 0;
    while (count3 < count) {
      const next = iterator2.next();
      if (next === null) break;
      count3++;
      vec.push(next);
    }
    bracketAfterTokens = vec.all();
  } else {
    const iterator = pinned(tokensAfter(file, constituentNode));
    let afterUnionOrIntersectionToken: TokensToken | null = null;
    for (let token = iterator.next(); token !== null; token = iterator.next()) {
      if (token.raw.end > parent.end) break;
      if ((token.is("&") || token.is("|")) && parent.contains(token.spannedSpan())) {
        afterUnionOrIntersectionToken = token;
        break;
      }
    }
    if (afterUnionOrIntersectionToken === null) return;
    removed.push(afterUnionOrIntersectionToken.span());
    const bracketAfterTokens2 = pinned(tokensBetween(file, constituentNode, afterUnionOrIntersectionToken));
    const count = bracketAfterTokens2.sizeHint()[0];
    const iterator2 = pinned(tokensBefore2(file, constituentNode));
    const iterator3 = pinned(bracketAfterTokens2.copy());
    const all = pinned(new Vec<TokensToken>());
    let count2 = 0;
    while (count2 < count) {
      const next = iterator2.next();
      if (next === null) break;
      count2++;
      all.push(next);
    }
    bracketBeforeTokens = all.all();
    const vec = pinned(new Vec<TokensToken>());
    let count3 = 0;
    while (count3 < count) {
      const next = iterator3.next();
      if (next === null) break;
      count3++;
      vec.push(next);
    }
    bracketAfterTokens = vec.all();
  }
  let end: u32 = constituentNode.span().end;
  if (!isOxlint) {
    for (const bracketBeforeToken of bracketBeforeTokens) removed.push(bracketBeforeToken.span());
    for (const token of bracketAfterTokens) {
      end = token.raw.end;
      removed.push(token.span());
    }
  }
  // oxlint points at the first of the two. tsgolint's constituent is the parenthesized type.
  const reportSpan =
    isOxlint && previous !== null
      ? previous[1].outerSpan()
      : isOxlint && previous === null
        ? constituentNode.outerSpan()
        : Span.new(constituentNode.span().start, end);
  let report = pinned(cx.report(reportSpan, message).commentsApplyAt(constituentNode.outerSpan()));
  let reportLives = true;
  try {
    if (previous !== null) {
      const [unionOrIntersection, previous2] = previous;
      // tsgolint 7.0 prints it with its parentheses and everything before it, starting at the end of the previous
      // token.
      const file = previous2.file;
      const outer = previous2.outerSpan();
      const text = file.language.isOxlint ? slice(file, Span.new(endOfTokenBefore(file, outer.start), outer.end)) : previous2.text();
      reportLives = false;
      const next = pinned(
        report
          .data("type", unionOrIntersection)
          .data("previous", text)
          .labelsWith(labels => {
            labels.first_2(`Type '${asUtf8(slice(file, outer))}' is first declared here.`);
            labels.push(constituentNode.outerSpan(), "");
          }),
      );
      if (reportLives) report.drop();
      report = next;
      reportLives = true;
    }
    reportLives = false;
    const gone = pinned(
      report.fix(fixer => {
        return mappedList<Span, Pinned<Fix>>(removed.all(), item => pinned(fixerRemove(fixer, item)));
      }),
    );
    gone.drop();
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

class Constituents implements Value {
  constructor(
    /** `Union` or `Intersection` */
    readonly tag: TypeTag,
    /** True if the union is an optional parameter's type. */
    readonly isOptionalParameterType: boolean,
    readonly uniqueConstituents: Inline<Pinned<Vec<TypeNode>>>,
    readonly cachedTypeMap: Inline<Pinned<IdMap<Type, TypeNode>>>,
  ) {}

  checkDuplicateRecursively(this: Pinned<Constituents>, constituentNode: TypeNode, cx: Pinned<Cx<NoDuplicateTypeConstituents>>): void {
    const unionOrIntersection = this.tag === TypeTag.Intersection ? "Intersection" : "Union";
    // Compare the syntax first, which is cheaper than getting the type. tsgolint 7.0 only compares the types, and
    // `{ a: 1 } | { a: 1 }` are two types.
    if (!cx.base.file.language.isOxlint) {
      const previous = this.uniqueConstituents.all().find(item => isRepeatedBy(item, constituentNode)) ?? null;
      if (previous !== null) {
        noDuplicateTypeConstituentsReport(cx, DUPLICATE, constituentNode, [unionOrIntersection, previous]);
        return;
      }
    }
    const ty = constituentNode.ty();
    if (isIntrinsicErrorType(ty) || ty.isUnresolved()) return;
    let isNew: boolean = false;
    const to = this.cachedTypeMap.ids.getOrInsertWithVec(ty.id, () => {
      isNew = true;
      return constituentNode;
    });
    const previous = aimed<TypeNode>(to);
    if (!isNew) {
      noDuplicateTypeConstituentsReport(cx, DUPLICATE, constituentNode, [unionOrIntersection, previous]);
      return;
    }
    if (this.isOptionalParameterType && ty.hasFlags(TYPE_FLAGS_UNDEFINED))
      noDuplicateTypeConstituentsReport(cx, UNNECESSARY, constituentNode, null);
    this.uniqueConstituents.push(constituentNode);
    if (constituentNode.tag() === this.tag) {
      const kind = constituentNode.kind();
      if (kind.kind === TypeKindTag.Union || kind.kind === TypeKindTag.Intersection) {
        const types = kind.value;
        for (const constituent of types.each(TypeNode)) this.checkDuplicateRecursively(constituent, cx);
      }
    }
  }
}
