"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAncestors, nodeEq } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove, fixerReplace } from "../../fix.ts";
import { objectArray, optionsObject } from "../../options.ts";
import { Kind as LintRuleKind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { tokenAfter } from "../../tokens/index.ts";
import { IdMap } from "../../types/id-set.ts";
import { TsNode } from "../../types/node.ts";
import {
  getWellKnownSymbolPropertyOfType,
  isObjectFlagSet,
  isObjectType,
  typeConstituents,
  unionConstituents,
} from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isBuiltinSymbolLike, isPromiseLike } from "../../types/utils/builtin-symbol-likes.ts";
import { fnsN2Includes_Str2, getConstrainedTypeAtLocation, includes_Str3 } from "../../types/utils/index.ts";
import { isTypeFlagSet } from "../../types/utils/type-flag-utils.ts";
import {
  type TypeOrValueSpecifier,
  parseTypeOrValueSpecifiers,
  typeMatchesSomeSpecifier,
} from "../../types/utils/type-or-value-specifier.ts";
import { isVisitedAsPattern } from "../../utils/oxlint.ts";
import { isHigherPrecedenceThanAwait } from "../../utils/ts-utils/precedence.ts";
import { WrappingFixerParams, getWrappingFixer } from "../../utils/ts-utils/wrapping-fixer.ts";
import { query } from "../../../model/lint/ast.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { OBJECT_FLAGS_INSTANTIATION_EXPRESSION_TYPE, TYPE_FLAGS_STRING_LIKE } from "../../../sema/check/services/vocabulary.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind } from "../../../sema/node.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Disallow using the spread operator when it might cause unexpected behavior. */
export class NoMisusedSpread implements Value {
  constructor(readonly allow: Pinned<Vec<TypeOrValueSpecifier>>) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-misused-spread", LintRuleKind.Problem)
      .getHasSuggestions()
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Spread]).props();
  }

  checkArrayOrCallSpread(node: Expr, cx: Pinned<Cx<NoMisusedSpread, Pinned<State>>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Spread) return;
    const argument = kind.value;
    const nodeParent = node.parent();
    if (nodeParent.kind !== NodeKind.Expr) return;
    const parent = nodeParent.value;
    const parentKind = parent.kind();
    if (parentKind.kind !== ExprKindTag.Call && !(parentKind.kind === ExprKindTag.Array && !isPattern(parent))) return;
    const ty = getConstrainedTypeAtLocation(argument);
    const to = cx.state.inLists.ids.getOrInsertWithVec(ty.id, () => isString(ty) && !typeMatchesSomeSpecifier(ty, this.allow.all()));
    const isMisused = aimed<boolean>(to);
    if (isMisused && !(node.file.language.isOxlint && isInUnvisitedComputedName({ kind: NodeKind.Expr, value: node }))) {
      cx.report(node, NO_STRING_SPREAD).drop();
      // In an `ArrayPattern` it's a `RestElement`.
      return;
    }
  }

  misuseInObject(ty: Type): MisusedSpreadMisuse | null {
    if (typeMatchesSomeSpecifier(ty, this.allow.all())) return null;
    if (isPromise(ty)) return { kind: MisusedSpreadMisuseKind.Promise };
    if (isFunctionWithoutProps(ty)) return { kind: MisusedSpreadMisuseKind.Function };
    if (isMap(ty)) {
      const iterator = pinned(unionConstituents(ty).iter());
      let found: boolean = true;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (!isIterableMap(next)) {
          found = false;
          break;
        }
      }
      return { kind: MisusedSpreadMisuseKind.Map, value: found };
    }
    if (isArray(ty)) return { kind: MisusedSpreadMisuseKind.Array };
    if (isIterable(ty) && !isString(ty)) {
      // TypeScript already flags a string.
      return { kind: MisusedSpreadMisuseKind.Iterable };
    }
    if (isClassInstance(ty)) return { kind: MisusedSpreadMisuseKind.ClassInstance };
    if (isClassDeclaration(ty)) return { kind: MisusedSpreadMisuseKind.ClassDeclaration };
    return null;
  }

  checkObjectSpread(node: Prop, cx: Pinned<Cx<NoMisusedSpread, Pinned<State>>>): void {
    if (node.kind() !== PropKind.Spread) return;
    const argument = node.value();
    const nodeParent = node.parent();
    if (!(argument !== null && nodeParent.kind === NodeKind.Expr)) return;
    const parent = nodeParent.value;
    // In an `ObjectPattern` it's a `RestElement`.
    if (!node.isJsxAttribute() && isPattern(parent)) return;
    const ty = getConstrainedTypeAtLocation(argument);
    const to = cx.state.inObjects.ids.getOrInsertWith_2<MisusedSpreadMisuse>(ty.id, (): MisusedSpreadMisuse | null =>
      this.misuseInObject(ty),
    );
    const misuse = aimed<MisusedSpreadMisuse | null>(to);
    if (misuse === null) return;
    if (node.file.language.isOxlint && isInUnvisitedComputedName({ kind: NodeKind.Prop, value: node })) return;
    const misuse2 = misuse;
    let message: Message;
    switch (misuse2.kind) {
      case MisusedSpreadMisuseKind.Promise:
        message = NO_PROMISE_SPREAD_IN_OBJECT;
        break;
      case MisusedSpreadMisuseKind.Function:
        message = NO_FUNCTION_SPREAD_IN_OBJECT;
        break;
      case MisusedSpreadMisuseKind.Map:
        message = NO_MAP_SPREAD_IN_OBJECT;
        break;
      case MisusedSpreadMisuseKind.Array:
        message = NO_ARRAY_SPREAD_IN_OBJECT;
        break;
      case MisusedSpreadMisuseKind.Iterable:
        message = NO_ITERABLE_SPREAD_IN_OBJECT;
        break;
      case MisusedSpreadMisuseKind.ClassInstance:
        message = NO_CLASS_INSTANCE_SPREAD_IN_OBJECT;
        break;
      case MisusedSpreadMisuseKind.ClassDeclaration:
        message = NO_CLASS_DECLARATION_SPREAD_IN_OBJECT;
        break;
    }
    const report = pinned(cx.report(node, message));
    let reportLives = true;
    try {
      const misuse2 = misuse;
      switch (misuse2.kind) {
        case MisusedSpreadMisuseKind.Promise: {
          if (node.file.language.isOxlint && isOutsideAwaitContext({ kind: NodeKind.Prop, value: node })) return;
          reportLives = false;
          const gone = pinned(
            report.suggest(ADD_AWAIT, (fixer: File): Pinned<Vec<Pinned<Fix>>> => {
              if (isHigherPrecedenceThanAwait(argument)) return vecOf<Pinned<Fix>>([pinned(fixerInsertBefore(fixer, argument, "await "))]);
              return vecOf<Pinned<Fix>>([
                pinned(fixerInsertBefore(fixer, argument, "await (")),
                pinned(fixerInsertAfter(fixer, argument, ")")),
              ]);
            }),
          );
          gone.drop();
          // tsgolint adds the `await` there too, which doesn't parse.
          return;
        }
        case MisusedSpreadMisuseKind.Map:
          if (misuse2.value) {
            reportLives = false;
            const gone = pinned(
              report.suggest(REPLACE_MAP_SPREAD_IN_OBJECT, (fixer: File): Pinned<Vec<Pinned<Fix>>> => {
                const kind = parent.kind();
                const isOnlyProperty = kind.kind === ExprKindTag.Object && kind.value.getLen(Prop) === 1;
                // tsgolint removes the braces and a `,` and leaves everything else in place.
                if (isOnlyProperty && fixer.language.isOxlint) {
                  const whole = parent.span();
                  const dots = node.span().start;
                  const spread = argument.outerSpan();
                  const after = tokenAfter(fixer, spread);
                  const comma = after !== null && after.isPunctuator(",") ? after : null;
                  return vecOf<Pinned<Fix>>([
                    pinned(fixerRemove(fixer, Span.new(whole.start, (whole.start + 1) >>> 0))),
                    pinned(fixerReplace(fixer, Span.new(dots, (dots + 3) >>> 0), "Object.fromEntries(")),
                    pinned(fixerReplace(fixer, Span.after(spread, comma !== null ? comma.raw.end : spread.end), ")")),
                    pinned(fixerRemove(fixer, Span.new((whole.end - 1) >>> 0, whole.end))),
                  ]);
                }
                let node2: Expr;
                let innerNodes: Lasting<Expr[]>;
                if (isOnlyProperty) {
                  node2 = parent;
                  innerNodes = [argument];
                } else {
                  node2 = argument;
                  innerNodes = [];
                }
                return vecOf<Pinned<Fix>>([
                  getWrappingFixer(
                    fixer,
                    new WrappingFixerParams(node2, innerNodes, (code: Lasting<Bytes[]>): Pinned<Buf> =>
                      concat(letters("Object.fromEntries("), code[0], letters(")")),
                    ),
                  ),
                ]);
              }),
            );
            gone.drop();
            return;
          }
          break;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  static new(options: Lasting<Json[]>): NoMisusedSpread {
    return new NoMisusedSpread(parseTypeOrValueSpecifiers(objectArray(optionsObject(options, 0), "allow")));
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoMisusedSpread, Pinned<State>>>): void {
    this.checkArrayOrCallSpread(node, cx);
  }

  onProp(node: Prop, cx: Pinned<Cx<NoMisusedSpread, Pinned<State>>>): void {
    this.checkObjectSpread(node, cx);
  }
}

const ADD_AWAIT: Message = Message.new("addAwait", "Add await operator.");

const NO_ARRAY_SPREAD_IN_OBJECT: Message = Message.new(
  "noArraySpreadInObject",
  "Using the spread operator on an array in an object will result in a list of indices.",
);

const NO_CLASS_DECLARATION_SPREAD_IN_OBJECT: Message = Message.new(
  "noClassDeclarationSpreadInObject",
  "Using the spread operator on class declarations will spread only their static properties, and will lose their class prototype.",
);

const NO_CLASS_INSTANCE_SPREAD_IN_OBJECT: Message = Message.new(
  "noClassInstanceSpreadInObject",
  "Using the spread operator on class instances will lose their class prototype.",
);

const NO_FUNCTION_SPREAD_IN_OBJECT: Message = Message.new(
  "noFunctionSpreadInObject",
  "Using the spread operator on a function without additional properties can cause unexpected behavior. Did you forget to call the function?",
);

const NO_ITERABLE_SPREAD_IN_OBJECT: Message = Message.new(
  "noIterableSpreadInObject",
  "Using the spread operator on an Iterable in an object can cause unexpected behavior.",
);

const NO_MAP_SPREAD_IN_OBJECT: Message = Message.new(
  "noMapSpreadInObject",
  "Using the spread operator on a Map in an object will result in an empty object. Did you mean to use `Object.fromEntries(map)` instead?",
);

const NO_PROMISE_SPREAD_IN_OBJECT: Message = Message.new(
  "noPromiseSpreadInObject",
  "Using the spread operator on Promise in an object can cause unexpected behavior. Did you forget to await the promise?",
);

const NO_STRING_SPREAD: Message = Message.new(
  "noStringSpread",
  'Using the spread operator on a string can mishandle special characters, as can `.split("")`.\n- `...` produces Unicode code points, which will decompose complex emojis into individual emojis\n- .split("") produces UTF-16 code units, which breaks rich characters in many languages\nConsider using `Intl.Segmenter` for locale-aware string decomposition.\nOtherwise, if you don\'t need to preserve emojis or other non-Ascii characters, disable this lint rule on this line or configure the \'allow\' rule option.',
);

const REPLACE_MAP_SPREAD_IN_OBJECT: Message = Message.new(
  "replaceMapSpreadInObject",
  "Replace map spread in object with `Object.fromEntries()`",
);

/** What's wrong with spreading a type into an object. */
export const enum MisusedSpreadMisuseKind {
  Promise,
  Function,
  /** True if every constituent is a `Map` or a `ReadonlyMap`. */
  Map,
  Array,
  Iterable,
  ClassInstance,
  ClassDeclaration,
}
export type MisusedSpreadMisuse =
  | { readonly kind: MisusedSpreadMisuseKind.Promise }
  | { readonly kind: MisusedSpreadMisuseKind.Function }
  | { readonly kind: MisusedSpreadMisuseKind.Map; readonly value: boolean }
  | { readonly kind: MisusedSpreadMisuseKind.Array }
  | { readonly kind: MisusedSpreadMisuseKind.Iterable }
  | { readonly kind: MisusedSpreadMisuseKind.ClassInstance }
  | { readonly kind: MisusedSpreadMisuseKind.ClassDeclaration };

/** Per-type results. Each constituent of a union is examined several times, and many spreads have the same type. */
export class State implements Value {
  constructor(
    readonly inObjects: Inline<Pinned<IdMap<Type, MisusedSpreadMisuse | null>>>,
    /** True if a spread in an array or a call should be reported. */
    readonly inLists: Inline<Pinned<IdMap<Type, boolean>>>,
  ) {}

  moved(): State {
    return new State(this.inObjects.moved(), this.inLists.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      IdMap.default(() => HashMap.default2<u32, MisusedSpreadMisuse | null, typeof ManualsOfU32>(ManualsOfU32)),
      IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
    );
  }
}

function isTypeRecurser(ty: Type, predicate: (a: Type) => boolean): boolean {
  if (ty.isUnionOrIntersection()) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isTypeRecurser(next, predicate)) {
        found = true;
        break;
      }
    }
    return found;
  }
  return predicate(ty);
}

function isIterable(ty: Type): boolean {
  const iterator = pinned(typeConstituents(ty).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (getWellKnownSymbolPropertyOfType(next, "iterator") !== null) {
      found = true;
      break;
    }
  }
  return found;
}

function isArray(ty: Type): boolean {
  return isTypeRecurser(ty, t => t.isArrayType() || t.isTupleType());
}

function isString(ty: Type): boolean {
  "use inline";
  return isTypeRecurser(ty, t => isTypeFlagSet(t, TYPE_FLAGS_STRING_LIKE));
}

function isFunctionWithoutProps(ty: Type): boolean {
  return isTypeRecurser(ty, t => !t.getCallSignatures().isEmpty() && t.getProperties().isEmpty());
}

function isPromise(ty: Type): boolean {
  return isTypeRecurser(ty, isPromiseLike);
}

function isClassInstance(ty: Type): boolean {
  return isTypeRecurser(ty, t => {
    // A type that has a construct signature itself is a class, or class-like.
    if (!t.getConstructSignatures().isEmpty()) return false;
    // If its symbol has one, the type is an instance.
    const symbol2 = t.getSymbol();
    if (symbol2 === null) return false;
    const file = symbol2.file;
    const declarations = query(file, q => q.declarations(symbol2.id));
    return declarations.some(x => !symbol2.getTypeAtLocationTsNode(TsNode.of(file, x)).getConstructSignatures().isEmpty());
  });
}

function isClassDeclaration(ty: Type): boolean {
  return isTypeRecurser(ty, t => {
    if (isObjectType(t) && isObjectFlagSet(t, OBJECT_FLAGS_INSTANTIATION_EXPRESSION_TYPE)) return true;
    const symbol2 = t.getSymbol();
    const tsNode = symbol2 !== null ? symbol2.valueDeclaration() : null;
    const kind = tsNode !== null ? tsNode.kind() : null;
    if (kind !== null && (kind === SemaNodeKind.ClassDeclaration || kind === SemaNodeKind.ClassExpression)) return true;
    return false;
  });
}

function isMap(ty: Type): boolean {
  "use inline";
  return isTypeRecurser(ty, t => isBuiltinSymbolLike<[string, string, string]>(t, ["Map", "ReadonlyMap", "WeakMap"], includes_Str3));
}

function isIterableMap(ty: Type): boolean {
  "use inline";
  return isTypeRecurser(ty, t => isBuiltinSymbolLike<[string, string]>(t, ["Map", "ReadonlyMap"], fnsN2Includes_Str2));
}

/**
 * True if the array or object literal is a pattern upstream: ESLint's `ArrayPattern` or `ObjectPattern`, or something
 * tsgolint's `patternVisitor` visits.
 */
function isPattern(literal: Expr): boolean {
  "use inline";
  if (literal.file.language.isOxlint) return isVisitedAsPattern(literal);
  return literal.isAssignmentTarget();
}

/** tsgolint's `patternVisitor` visits a `PropertyAssignment`'s initializer but nothing in its computed name. */
function isInUnvisitedComputedName(node: Node): boolean {
  let child = node;
  const iterator = pinned(nodeAncestors(node));
  for (let parent = iterator.next(); parent !== null; parent = iterator.next()) {
    if (child.kind === NodeKind.Expr && parent.kind === NodeKind.Prop) {
      const key = child.value;
      const prop = parent.value;
      if (prop.kind() === PropKind.Init && prop.computedKey()?.eq2(key) === true) {
        const parent = prop.parent();
        if (parent.kind === NodeKind.Expr && isVisitedAsPattern(parent.value)) return true;
      }
    }
    child = parent;
  }
  return false;
}

/**
 * True if an `await` at `node` is a syntax error: the innermost enclosing function isn't `async`, or it's in the
 * initializer of a class or enum member, in a parameter, or in a namespace.
 */
function isOutsideAwaitContext(node: Node): boolean {
  let below = node;
  const iterator = pinned(nodeAncestors(node));
  for (let above = iterator.next(); above !== null; above = iterator.next()) {
    switch (above.kind) {
      case NodeKind.Param:
        return true;
      case NodeKind.Func: {
        const func = above.value;
        return !func.isAsync();
      }
      case NodeKind.Member: {
        const member = above.value;
        const init = member.init();
        if (init !== null && nodeEq({ kind: NodeKind.Expr, value: init }, below)) return true;
        break;
      }
      case NodeKind.EnumMember:
        return true;
      case NodeKind.Stmt: {
        const stmt = above.value;
        if (stmt.asModule() !== null) return true;
        break;
      }
    }
    below = above as Node;
  }
  return false;
}
