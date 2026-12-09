"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { defined } from "../../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf, letters, subarray } from "dough";
import { OfBytes4, OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";
import { type Func, type Key, KeyKindTag, Param, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import { type Pat, PatElem, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { fixerInsertAfter, fixerRemove } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { typesCompilerOptions } from "../../types/index.ts";
import type { TsSymbol } from "../../types/symbol.ts";
import { CompilerOption, isStrictCompilerOptionEnabled, isTypeParameter } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isRestParameterDeclaration } from "../../types/utils/misc.ts";
import { isTypeAnyType, isTypeUnknownType } from "../../types/utils/predicates.ts";
import { isTypeFlagSet } from "../../types/utils/type-flag-utils.ts";
import { reportAtLineZero } from "../../utils/ts-utils/nodes.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  ELEMENT_FLAGS_REQUIRED,
  SYMBOL_FLAGS_OPTIONAL,
  TYPE_FLAGS_BIG_INT_LIKE,
  TYPE_FLAGS_BOOLEAN_LIKE,
  TYPE_FLAGS_ES_SYMBOL_LIKE,
  TYPE_FLAGS_NUMBER_LIKE,
  TYPE_FLAGS_STRING_LIKE,
  TYPE_FLAGS_UNDEFINED,
  TYPE_FLAGS_UNION_OR_INTERSECTION,
  type TupleInfo,
} from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow default values that will never be used. */
export class NoUselessDefaultAssignment implements Value {
  constructor(readonly allowRuleToRunWithoutStrictNullChecksIKnowWhatIAmDoing: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-useless-default-assignment", Kind.Suggestion)
      .getHasSuggestions()
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().finish().params().withPats([PatTag.Object, PatTag.Array]).withExprs([ExprTag.Assign]);
  }

  static new(options: Lasting<Json[]>): NoUselessDefaultAssignment {
    "use inline";
    return new NoUselessDefaultAssignment(
      objectBoolOr(optionsObject(options, 0), "allowRuleToRunWithoutStrictNullChecksIKnowWhatIAmDoing", false),
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    const compilerOptions = typesCompilerOptions(file);
    if (
      !isStrictCompilerOptionEnabled(compilerOptions, CompilerOption.StrictNullChecks) &&
      !this.allowRuleToRunWithoutStrictNullChecksIKnowWhatIAmDoing
    )
      on = on.finish();
    on = on.params().withPats([PatTag.Object, PatTag.Array]);
    // tsgolint ignores the defaults in a destructuring assignment.
    if (file.language.isOxlint) return on.copy();
    return on.withExprs([ExprTag.Assign]);
  }

  start(given: File): Pinned<IdMap<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>> | null {
    return IdMap.default<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>(() =>
      HashMap.default2<u32, Pinned<HashSet<Bytes, typeof OfBytes4>>, typeof ManualsOfU32>(ManualsOfU32),
    );
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUselessDefaultAssignment, Pinned<IdMap<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>>>>): void {
    const kind = node.kind();
    if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
      const { target, value } = kind;
      if (value.withJsdocCast().isIdent("undefined") && node.isAssignmentTarget()) {
        const removal = Span.new(target.span().end, node.span().end);
        reportUseless(USELESS_UNDEFINED, value, removal, "property", cx);
      }
    }
  }

  onPat(pattern: Pat, cx: Pinned<Cx<NoUselessDefaultAssignment, Pinned<IdMap<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>>>>): void {
    const kind = pattern.kind();
    if (kind.kind === PatKindTag.Object) {
      const properties = kind.value;
      for (const it of properties.each(PatProp)) checkProperty(it, cx);
      return;
    }
    if (kind.kind === PatKindTag.Array) {
      const elements = kind.value;
      let source: [Type, TupleInfo] | null | undefined = undefined as [Type, TupleInfo] | null | undefined;
      let count = 0;
      for (const element of elements.each(PatElem)) {
        const i = count++;
        const ref = new Ref<[Type, TupleInfo] | null | undefined>(source);
        checkElement(pattern, i, element, ref, cx);
        source = ref.value;
      }
    }
  }

  onParam(param: Param, cx: Pinned<Cx<NoUselessDefaultAssignment, Pinned<IdMap<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>>>>): void {
    checkParameter(param, cx);
  }

  finish(cx: Pinned<Cx<NoUselessDefaultAssignment, Pinned<IdMap<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>>>>): void {
    reportAtLineZero(cx, NO_STRICT_NULL_CHECK);
  }
}

const NO_STRICT_NULL_CHECK: Message = Message.new(
  "noStrictNullCheck",
  "This rule requires the `strictNullChecks` compiler option to be turned on to function correctly.",
);

const PREFER_OPTIONAL_SYNTAX: Message = Message.new(
  "preferOptionalSyntax",
  "Using `= undefined` to make a parameter optional adds unnecessary runtime logic.",
);

const REMOVE_DEFAULT_ASSIGNMENT: Message = Message.new("removeDefaultAssignment", "Remove the default value.");

const USELESS_DEFAULT_ASSIGNMENT: Message = Message.new(
  "uselessDefaultAssignment",
  "Default value is useless because the {{ type }} is not optional.",
);

const USELESS_UNDEFINED: Message = Message.new(
  "uselessUndefined",
  "Default value is useless because it is undefined. Optional {{ type }}s are already undefined by default.",
);

const USE_OPTIONAL_SYNTAX: Message = Message.new("useOptionalSyntax", "Use the `?` optional syntax instead.");

function canBeUndefined(ty: Type): boolean {
  return isTypeAnyType(ty) || isTypeUnknownType(ty) || ty.isUnresolved() || isTypeFlagSet(ty, TYPE_FLAGS_UNDEFINED);
}

function getArrayElementType(arrayType: Type, elementIndex: usize): Type | null {
  if (arrayType.isTupleType()) {
    const elementType = arrayType.getTypeArguments().get(elementIndex);
    if (elementType !== null) return elementType;
  }
  return arrayType.getNumberIndexType();
}

/**
 * As upstream, the `a` in the computed key `[a]` is used as the name. tsgolint only finds a name there for an
 * unparenthesized identifier or literal, and it also accepts the empty name.
 */
function getPropertyName(key: Key, isOxlint: boolean): Bytes | null {
  const kind = key.kind;
  let name: Bytes;
  switch (kind.kind) {
    case KeyKindTag.Ident:
      name = kind.value.bytes();
      break;
    case KeyKindTag.String:
      name = kind.value.bytes();
      break;
    case KeyKindTag.Number:
      name = kind.value.bytes();
      break;
    case KeyKindTag.ComputedString:
      name = kind.value.bytes();
      break;
    case KeyKindTag.ComputedNumber:
      name = kind.value.bytes();
      break;
    case KeyKindTag.Private:
      return null;
    case KeyKindTag.Computed: {
      const e = kind.value;
      if (isOxlint && e.isParenthesized()) return null;
      const kind2 = kind.value.kind();
      switch (kind2.kind) {
        case ExprKindTag.Ident:
          name = kind2.value.bytes();
          break;
        case ExprKindTag.String:
          name = kind2.value.bytes();
          break;
        case ExprKindTag.Template: {
          const template = kind2.value;
          const templateStatic = template.asStatic();
          if (templateStatic === null) return null;
          name = templateStatic.bytes();
          break;
        }
        case ExprKindTag.Null:
          if (!isOxlint) {
            name = letters("null");
            break;
          }
          return null;
        case ExprKindTag.True:
          if (!isOxlint) {
            name = letters("true");
            break;
          }
          return null;
        case ExprKindTag.False:
          if (!isOxlint) {
            name = letters("false");
            break;
          }
          return null;
        default:
          return null;
      }
      break;
    }
  }
  return isOxlint || name.length !== 0 ? name : null;
}

/**
 * Returns the names for which upstream's `hasPropertyInAllBranches(expression, name)` is true: the properties that
 * every branch of `expression` has, provided all branches are object literals.
 */
function getPropertiesInAllBranches(expression: Expr, isOxlint: boolean): HashSet<Bytes, typeof OfBytes4> {
  // For each name, how many branches have it, and the last branch that does.
  const found = pinned(HashMap.default2<Bytes, [u32, u32], typeof OfBytes4>(OfBytes4));
  let branches: u32 = 0;
  const rest = pinned(new Vec<Expr>(96));
  rest.push(expression);
  while (rest.length > 0) {
    const branch = rest.pop();
    const kind = branch.kind();
    if (kind.kind === ExprKindTag.Object) {
      const properties = kind.value;
      branches = (branches + 1) >>> 0;
      for (const property of properties.each(Prop)) {
        const f = (prop: Prop): Bytes | null => {
          const key = prop.key();
          if (key === null) return null;
          return getPropertyName(key, isOxlint);
        };
        const name = f(property);
        if (name === null) continue;
        const x = found.findOrInsert(name, [0, 0]);
        if (found.rows.values.room[x][1] !== branches) {
          found.rows.values.room[x] = [(found.rows.values.room[x][0] + 1) >>> 0, found.rows.values.room[x][1]];
          found.rows.values.room[x] = [found.rows.values.room[x][0], branches];
        }
      }
    } else if (kind.kind === ExprKindTag.Cond) {
      const { yes, no } = kind;
      rest.pushAll(yes, no);
    } else {
      return HashSet.default2(OfBytes4);
    }
  }
  const iterator = pinned(found.intoIter());
  const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const count = next[1][0];
    if (count !== branches) continue;
    const value = next[0];
    set.insert(value);
  }
  return set.moved();
}

/** Returns the index of `item` in `list`, whose elements are in source order. */
function indexIn<
  T extends { span(): Span; eq(other: T): boolean; isSynthetic(): boolean },
  TClass extends { fromRaw(file: File, id: u32): T },
>(list: List<T>, item: T, classOfT: TClass): usize | null {
  const indexOfStart = list.indexOfStart(item.span().start, classOfT);
  const index = indexOfStart !== null ? (list.get(indexOfStart, classOfT)?.eq(item) === true ? indexOfStart : null) : null;
  if (index !== null) return index;
  const iterator = pinned(list.iter());
  let found: usize | null = null;
  let count = 0;
  for (let next = iterator.next(classOfT); next !== null; next = iterator.next(classOfT)) {
    if (next.eq(item)) {
      found = count;
      break;
    }
    count++;
  }
  return found;
}

/** Returns the index of `param` among everything between `func`'s parentheses. */
function indexOfParameter(func: Func, param: Param): usize | null {
  const thisParam = func.thisParam();
  if (thisParam !== null && thisParam.eq(param)) return 0;
  const index = indexIn(func.params(), param, Param);
  if (index === null) return null;
  return index + bitOf(thisParam !== null);
}

function isConditionalOrLogical(expression: Expr): boolean {
  "use inline";
  const kind = expression.kind();
  if (
    kind.kind === ExprKindTag.Cond ||
    (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish))
  )
    return true;
  return false;
}

/** Returns the type of the property that `property`, in an object pattern, reads. */
function getTypeOfProperty(
  property: PatProp,
  cx: Pinned<Cx<NoUselessDefaultAssignment, Pinned<IdMap<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>>>>,
): Type | null {
  const parent = property.parent();
  if (parent.kind !== NodeKind.Pat) return null;
  const objectPattern = parent.value;
  const isOxlint = cx.base.file.language.isOxlint;
  const sourceType = getSourceTypeForPattern(objectPattern, cx);
  if (sourceType === null) return null;
  const key = property.key();
  if (key === null) return null;
  const propertyName = getPropertyName(key, isOxlint);
  if (propertyName === null) return null;
  const sourceTypeSymbol = sourceType.getProperty(propertyName);
  if (sourceTypeSymbol === null) return null;
  if (sourceTypeSymbol.hasFlags(SYMBOL_FLAGS_OPTIONAL)) {
    const parent = objectPattern.parent();
    const init = parent.kind === NodeKind.VarDecl ? parent.value.init() : null;
    // tsgolint only knows an optional property's type if every branch of the initializer sets it.
    const init2 = init !== null ? (isOxlint || isConditionalOrLogical(init) ? init : null) : null;
    if (init2 !== null) {
      const properties = cx.state.getOrInsertWith(init2, () => getPropertiesInAllBranches(init2, isOxlint));
      if (!properties.has(propertyName)) return null;
    } else if (init2 === null && isOxlint) {
      return null;
    }
  }
  return sourceTypeSymbol.getType();
}

/** Returns the type of the value that the object or array pattern `pattern` destructures. */
function getSourceTypeForPattern(
  pattern: Pat,
  cx: Pinned<Cx<NoUselessDefaultAssignment, Pinned<IdMap<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>>>>,
): Type | null {
  // tsgolint also handles a rest parameter, a rest element and a parameter of a function without a body.
  const isOxlint = cx.base.file.language.isOxlint;
  const parent = pattern.parent();
  switch (parent.kind) {
    case NodeKind.VarDecl: {
      const declarator = parent.value;
      const init = declarator.init();
      if (init === null) return null;
      return init.ty();
    }
    case NodeKind.Param: {
      const param = parent.value;
      if (isOxlint || (!param.isRest() && !param.isParameterProperty())) {
        const func = param.func();
        if (!(func !== null && (isOxlint || func.hasBody()))) return null;
        const index = indexOfParameter(func, param);
        if (index === null) return null;
        let paramIndex: usize = index;
        const signature = func.signature();
        if (signature === null) return null;
        if (signature.thisParameter() !== null) {
          if (paramIndex < 1) return null;
          paramIndex -= 1;
        }
        const parameters = signature.getParameters().get(paramIndex);
        if (parameters === null) return null;
        return parameters.getType();
      }
      break;
    }
    case NodeKind.PatProp: {
      const property = parent.value;
      if (!property.isRest()) return getTypeOfProperty(property, cx);
      break;
    }
    case NodeKind.PatElem: {
      const element = parent.value;
      if (isOxlint || !element.isRest()) {
        const parent = element.parent();
        if (parent.kind !== NodeKind.Pat) return null;
        const arrayPattern = parent.value;
        const kind = arrayPattern.kind();
        if (kind.kind !== PatKindTag.Array) return null;
        const elements = kind.value;
        const arrayType = getSourceTypeForPattern(arrayPattern, cx);
        if (arrayType === null) return null;
        const elementIndex = indexIn(elements, element, PatElem);
        if (elementIndex === null) return null;
        return getArrayElementType(arrayType, elementIndex);
      }
      break;
    }
  }
  return null;
}

/** tsgolint's `isSimpleTypeForMessage` */
function isSimpleTypeForMessage(ty: Type): boolean {
  if (ty.hasFlags(TYPE_FLAGS_UNION_OR_INTERSECTION)) return false;
  const primitiveLike =
    TYPE_FLAGS_STRING_LIKE | TYPE_FLAGS_NUMBER_LIKE | TYPE_FLAGS_BOOLEAN_LIKE | TYPE_FLAGS_BIG_INT_LIKE | TYPE_FLAGS_ES_SYMBOL_LIKE;
  if (ty.hasFlags(primitiveLike)) return true;
  const tySymbol = ty.symbol();
  return tySymbol !== null && tySymbol.getName().length !== 0;
}

/** tsgolint reports the default including its parentheses. */
function reportDefault(
  right: Expr,
  message: Message,
  cx: Pinned<Cx<NoUselessDefaultAssignment, Pinned<IdMap<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>>>>,
): Report {
  if (cx.base.file.language.isOxlint && right.isParenthesized()) return cx.report(right.outerSpan(), message);
  return cx.report(right, message);
}

/** `removal` runs from the end of the thing that has the default `right` to the end of the default. */
function reportUseless(
  message: Message,
  right: Expr,
  removal: Span,
  ty: string,
  cx: Pinned<Cx<NoUselessDefaultAssignment, Pinned<IdMap<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>>>>,
): void {
  let report = pinned(reportDefault(right, message, cx).data("type", ty));
  let reportLives = true;
  try {
    if (cx.base.file.language.isOxlint) {
      reportLives = false;
      const next = pinned(report.data("types", ty === "property" ? "properties" : "parameters"));
      if (reportLives) report.drop();
      report = next;
      reportLives = true;
    }
    reportLives = false;
    report.suggest(REMOVE_DEFAULT_ASSIGNMENT, fixer => pinned(fixerRemove(fixer, removal))).drop();
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

/**
 * `value` is the type of the thing that has the default, if it's known as a single type. `target` is that thing's type
 * annotation, or its name.
 */
function reportUselessDefault(
  right: Expr,
  removal: Span,
  target: Span,
  ty: string,
  value: Type | null,
  cx: Pinned<Cx<NoUselessDefaultAssignment, Pinned<IdMap<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>>>>,
): void {
  const named = value !== null && isSimpleTypeForMessage(value) ? value : null;
  let report: Pinned<Report> = reportDefault(right, USELESS_DEFAULT_ASSIGNMENT, cx)
    .data("type", ty)
    .labelsWith(labels => {
      labels.first("Default value");
      if (named !== null) {
        labels.push_2(target, `${ty} type \`${asUtf8(named.toText().bytes())}\` is not nullish`);
      }
      labels.push(right.outerSpan(), "");
    });
  let reportLives = true;
  try {
    if (cx.base.file.language.isOxlint) {
      const why =
        named !== null
          ? pinned(concat(letters(" has type `"), named.toText().bytes(), letters("` (not nullish)")))
          : pinned(Buf.ofText(" is not nullish"));
      reportLives = false;
      const next = pinned(report.data("why", why));
      if (reportLives) report.drop();
      report = next;
      reportLives = true;
    }
    reportLives = false;
    report.suggest(REMOVE_DEFAULT_ASSIGNMENT, fixer => pinned(fixerRemove(fixer, removal))).drop();
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

function checkParameter(
  param: Param,
  cx: Pinned<Cx<NoUselessDefaultAssignment, Pinned<IdMap<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>>>>,
): void {
  const expr = param.default();
  const right = expr !== null ? expr.withJsdocCast() : null;
  if (right === null) return;
  const removal = Span.new(param.bindingSpan().end, param.span().end);
  if (right.isIdent("undefined")) {
    const ty = param.ty();
    if (!(ty !== null && canBeUndefined(ty.ty()))) {
      reportUseless(USELESS_UNDEFINED, right, removal, "parameter", cx);
      return;
    }
    const gone = pinned(
      reportDefault(right, PREFER_OPTIONAL_SYNTAX, cx).suggest(USE_OPTIONAL_SYNTAX, fixer => {
        const fixes = pinned(vecOf([pinned(fixerRemove(fixer, removal))]));
        const name = param.pat().asIdent();
        if (name !== null) {
          const nameEnd = (param.pat().span().start + (name.bytes().length >>> 0)) >>> 0;
          fixes.push(pinned(fixerInsertAfter(fixer, Span.empty(nameEnd), "?")));
        }
        return fixes;
      }),
    );
    gone.drop();
    return;
  }
  // Only a function expression has a contextual type that tells what it's called with.
  if (param.isParameterProperty()) return;
  const it = param.func();
  if (it === null) return;
  const kind = it.kind();
  const func = kind === FnKind.Arrow || kind === FnKind.Expr ? it : null;
  if (func === null) return;
  const owner = func.owner();
  if (owner.kind !== NodeKind.Expr) return;
  const functionExpression = owner.value;
  const paramIndex = indexOfParameter(func, param);
  if (paramIndex === null) return;
  const contextualType = functionExpression.tsNode().getContextualType();
  if (contextualType === null) return;
  const signatures = contextualType.getCallSignatures();
  const signature = signatures.first();
  if (signature === null || signature.declaration()?.eq(func.tsNode()) === true) return;
  // tsgolint only checks the first signature.
  const checkedCount = cx.base.file.language.isOxlint ? 1 : signatures.len();
  const iterator = pinned(signatures.iter());
  let found: boolean = false;
  let count = 0;
  while (count < checkedCount) {
    const next = iterator.next();
    if (next === null) break;
    count++;
    const paramSymbol = next.getParameters().get(paramIndex);
    let holds: boolean;
    if (paramSymbol === null) {
      holds = true;
    } else {
      const decl = paramSymbol.valueDeclaration();
      if ((decl !== null && isRestParameterDeclaration(decl)) || paramSymbol.hasFlags(SYMBOL_FLAGS_OPTIONAL)) {
        holds = true;
      } else {
        const paramType = paramSymbol.getType();
        holds = isTypeParameter(paramType) || canBeUndefined(paramType);
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  if (!found) {
    const iterator = pinned(signatures.iter());
    let tsSymbol: TsSymbol | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const parameters = next.getParameters().get(paramIndex);
      if (parameters !== null) {
        tsSymbol = parameters;
        break;
      }
    }
    const ty = param.ty();
    const target = ty !== null ? ty.outerSpan() : param.pat().span();
    reportUselessDefault(right, removal, target, "parameter", tsSymbol !== null ? tsSymbol.getType() : null, cx);
  }
}

function checkProperty(
  property: PatProp,
  cx: Pinned<Cx<NoUselessDefaultAssignment, Pinned<IdMap<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>>>>,
): void {
  const expr = property.default();
  const right = expr !== null ? expr.withJsdocCast() : null;
  if (right === null) return;
  const removal = Span.new(property.value().span().end, property.span().end);
  if (right.isIdent("undefined")) {
    reportUseless(USELESS_UNDEFINED, right, removal, "property", cx);
    return;
  }
  const ty = getTypeOfProperty(property, cx);
  if (ty !== null && !canBeUndefined(ty)) reportUselessDefault(right, removal, property.value().span(), "property", ty, cx);
}

/**
 * `element` is the one at `elementIndex` in `arrayPattern`. `source` caches the type `arrayPattern` destructures,
 * if that's a tuple type.
 */
function checkElement(
  arrayPattern: Pat,
  elementIndex: usize,
  element: PatElem,
  source: Ref<[Type, TupleInfo] | null | undefined>,
  cx: Pinned<Cx<NoUselessDefaultAssignment, Pinned<IdMap<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>>>>,
): void {
  const left = element.pat();
  const expr = element.default();
  const right = expr !== null ? expr.withJsdocCast() : null;
  if (!(left !== null && right !== null)) return;
  const removal = Span.new(left.span().end, element.span().end);
  if (right.isIdent("undefined")) {
    reportUseless(USELESS_UNDEFINED, right, removal, "property", cx);
    return;
  }
  if (source.value === undefined) {
    const f = (): [Type, TupleInfo] | null => {
      const sourceType = getSourceTypeForPattern(arrayPattern, cx);
      if (sourceType === null) return null;
      const target = sourceType.tupleTarget();
      if (!(target !== null && sourceType.isTupleType())) return null;
      return [sourceType, target];
    };
    source.value = f();
  }
  const defined2 = defined(source.value);
  if (defined2 === null) return;
  const [sourceType, target] = defined2;
  const tupleArgs = sourceType.getTypeArguments();
  if (elementIndex >= tupleArgs.len() || elementIndex >= target.minLength) return;
  const fixedLength = target.fixedLength;
  let end: usize = tupleArgs.len();
  if (cx.base.file.language.isOxlint && elementIndex >= fixedLength) {
    // tsgolint: a trailing element can't reach this position if too many required elements precede it.
    const flags = target.elementFlags;
    let position: usize = fixedLength;
    end = fixedLength;
    while (end < tupleArgs.len() && position <= elementIndex) {
      position += bitOf(end < flags.length && (flags[end] & ELEMENT_FLAGS_REQUIRED) !== 0);
      end++;
    }
  }
  const x = elementIndex < fixedLength;
  let isUsed: boolean;
  if (x) {
    const ty = tupleArgs.get(elementIndex);
    isUsed = ty !== null && canBeUndefined(ty);
  } else {
    const iterator = pinned(tupleArgs.iter());
    let found: boolean = false;
    let count = 0;
    let count2 = 0;
    while (count2 < end) {
      const next = iterator.next();
      if (next === null) break;
      count2++;
      if (!(count++ >= fixedLength)) continue;
      if (canBeUndefined(next)) {
        found = true;
        break;
      }
    }
    isUsed = found;
  }
  if (!isUsed) {
    const iterator = pinned(tupleArgs.iter());
    const all = pinned(new Vec<Type>());
    let count = 0;
    let count2 = 0;
    while (count2 < end) {
      const next = iterator.next();
      if (next === null) break;
      count2++;
      if (!(count++ >= fixedLength)) continue;
      all.push(next);
    }
    let candidates = all.all();
    const x = elementIndex < fixedLength;
    let value: Type | null;
    if (x) {
      value = tupleArgs.get(elementIndex);
    } else if (!x && cx.base.file.language.isOxlint) {
      // tsgolint prints `getUnionType` of the candidates, which is only known here if they're all the same type.
      const left = candidates;
      if (left.length > 0) candidates = subarray(left, 1);
      if (left.length > 0) {
        const first = left[0];
        let found: boolean = true;
        for (;;) {
          const left = candidates;
          if (left.length === 0) break;
          candidates = subarray(left, 1);
          if (!left[0].eq2(first)) {
            found = false;
            break;
          }
        }
        value = found ? left[0] : null;
      } else {
        value = null;
      }
    } else {
      value = null;
    }
    reportUselessDefault(right, removal, left.span(), "property", value, cx);
  }
}
