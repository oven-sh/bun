"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame, isText } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { type Node as WalkNode, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectHas, objectStrings, optionsObject } from "../../options.ts";
import { Kind as LintRuleKind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED, newNodeTags, nodeTagsExprs } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { IdMap, IdSet } from "../../types/id-set.ts";
import { TsNode } from "../../types/node.ts";
import { getWellKnownSymbolPropertyOfType } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { matchesTypeOrBaseType } from "../../types/utils/base-type-utils.ts";
import { isBuiltinSymbolLike } from "../../types/utils/builtin-symbol-likes.ts";
import { getTypeName } from "../../types/utils/get-type-name.ts";
import { getConstrainedTypeAtLocation, isSymbolFromDefaultLibrary_OptionTsSymbol, strIncludes } from "../../types/utils/index.ts";
import { isLiteral } from "../../utils/ast-utils.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { query } from "../../../model/lint/ast.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import {
  type NodeRef,
  TYPE_FLAGS_ANY,
  TYPE_FLAGS_BOOLEAN_LIKE,
  TYPE_FLAGS_NEVER,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_PRIMITIVE,
  TYPE_FLAGS_STRING_LIKE,
  TYPE_FLAGS_TYPE_PARAMETER,
  TYPE_FLAGS_UNION_OR_INTERSECTION,
  TYPE_FLAGS_UNKNOWN,
  TYPE_FLAGS_VOID_LIKE,
} from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind } from "../../../sema/node.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

const KINDS: [ExprTag, ExprTag, ExprTag, ExprTag] = [ExprTag.Binary, ExprTag.Assign, ExprTag.Call, ExprTag.Template];

const ON_TABLE_4: Lasting<ExprTag[]> = [KINDS[0], KINDS[1], KINDS[2], KINDS[3]];

/** Require `.toString()` and `.toLocaleString()` to only be called on objects which provide useful information when stringified. */
export class NoBaseToString implements Value {
  constructor(
    readonly ignoredTypeNames: Pinned<Vec<Pinned<Buf>>>,
    /** True if one of them contains a `[`. */
    readonly ignoresNameWithBracket: boolean,
    readonly checkUnknown: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-base-to-string", LintRuleKind.Suggestion).withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs(ON_TABLE_4).withEnter(nodeTagsExprs(newNodeTags(), ON_TABLE_4));
  }

  isIgnored(name: Bytes): boolean {
    "use inline";
    return this.ignoredTypeNames.all().some(x => isSame(x.bytes(), name));
  }

  /** `ignoredTypeNames.includes(getTypeName(checker, type))` */
  hasIgnoredName(ty: Type): boolean {
    // The text of an array or tuple type without its own name contains a `[`. It also contains the text of every
    // type inside it, which would be printed again for each of them.
    return (
      (this.ignoresNameWithBracket || !(ty.aliasSymbol() === null && (ty.isTupleType() || ty.isArrayType()))) &&
      this.isIgnored(getTypeName(ty).bytes())
    );
  }

  collectTupleCertainty(ty: Type, walk: Pinned<Walk>): Usefulness {
    let certainty = Usefulness.Always;
    const iterator = pinned(ty.getTypeArguments().intoIter());
    for (let t = iterator.next(); t !== null; t = iterator.next()) {
      switch (this.collectToStringCertainty(t, walk)) {
        case Usefulness.Never:
          return Usefulness.Never;
        case Usefulness.Sometimes:
          certainty = Usefulness.Sometimes;
          break;
        default:
          break;
      }
    }
    return certainty;
  }

  collectArrayCertainty(ty: Type, walk: Pinned<Walk>): Usefulness {
    const elemType = ty.getNumberIndexType();
    if (elemType !== null) return this.collectToStringCertainty(elemType, walk);
    return Usefulness.Always;
  }

  collectElementsCertainty(ty: Type, walk: Pinned<Walk>): Usefulness {
    "use inline";
    if (ty.isTupleType()) return this.collectTupleCertainty(ty, walk);
    return this.collectArrayCertainty(ty, walk);
  }

  collectJoinCertainty(ty: Type, walk: Pinned<Walk>): Usefulness {
    if (!isSafeToRecurse(init())) return Usefulness.Always;
    if (ty.isUnion()) return collectUnionTypeCertainty(ty, t => this.collectJoinCertainty(t, walk));
    if (ty.isIntersection()) return collectIntersectionTypeCertainty(ty, t => this.collectJoinCertainty(t, walk));
    if (ty.isTupleType()) return this.collectTupleCertainty(ty, walk);
    if (ty.isArrayType()) return this.collectArrayCertainty(ty, walk);
    return Usefulness.Always;
  }

  /**
   * True if the array or tuple type `ty` is `Always` regardless of what's in `visited`.
   *
   * Upstream examines the types in a cycle once for every path that reaches them, which never finishes when a dozen
   * of them refer to each other. This examines every type once and assumes the ones inside it are `Always`. If
   * nothing else turns up, every path gives the same result.
   *
   * The result is cached for every type it reached, so that the rest of a chain isn't re-examined from each of its
   * links.
   */
  isAlwaysOnEveryPath(ty: Type, walk: Pinned<Walk>): boolean {
    walk.assumed = IdSet.new();
    walk.assumed.insert(ty);
    walk.pending.push(ty);
    const assumed = pinned(new Vec<Type>());
    const others = pinned(new Vec<Type>());
    while (walk.pending.length > 0) {
      const t = walk.pending.pop();
      assumed.push(t);
      walk.examining = t as Type | null;
      walk.foundNonAlways = false;
      this.collectElementsCertainty(t, walk);
      if (walk.foundNonAlways) others.push(t);
    }
    walk.assumed = null;
    const reachedFrom = pinned(walk.reachedFrom.taken());
    if (others.length === 0) {
      for (const item of assumed.all()) walk.isAlways.insert(item, true);
      return true;
    }
    // Find every type that contains one of `others`, at any depth.
    const containers = pinned(
      IdMap.default<Type, Pinned<Vec<Type>>>(() => HashMap.default2<u32, Pinned<Vec<Type>>, typeof ManualsOfU32>(ManualsOfU32)),
    );
    const all = reachedFrom.all();
    for (const [inner, outer] of all) {
      const list = containers.getOrInsertWith(inner, () => {
        return new Vec<Type>(64);
      });
      if (outer !== null) list.push(outer);
    }
    const types = others.all();
    const set: Pinned<IdSet<Type>> = IdSet.default();
    for (const it of types) set.insert(it);
    while (others.length > 0) {
      const t = others.pop();
      const types = containers.get(t);
      const types2: Lasting<Type[]> = types !== null ? types.all() : [];
      for (const outer of types2) if (set.insert(outer)) others.push(outer);
    }
    for (const item of assumed.all()) {
      const value = !set.contains(item);
      walk.isAlways.insert(item, value);
    }
    return false;
  }

  collectToStringCertainty(ty: Type, walk: Pinned<Walk>): Usefulness {
    "use inline";
    const certainty = this.toStringCertainty(ty, walk);
    walk.foundNonAlways ||= certainty !== Usefulness.Always;
    return certainty;
  }

  toStringCertainty(ty: Type, walk: Pinned<Walk>): Usefulness {
    if (!isSafeToRecurse(init())) {
      walk.foundNonAlways = true;
      walk.wasCutOff = true;
      return Usefulness.Always;
    }
    // A self-referencing array or tuple type isn't reported.
    if (walk.assumed === null) {
      const all = walk.visited.all();
      const revisited = positionFrom(0, all.length, i => all[i].eq2(ty));
      if (revisited !== null) {
        const firstRevisited = walk.firstRevisited;
        walk.firstRevisited = firstRevisited !== null ? Math.min(firstRevisited, revisited) : revisited;
        return Usefulness.Always;
      }
    }
    const flags = ty.flags();
    // Everything below would return `Always` for these.
    if ((flags & (TYPE_FLAGS_PRIMITIVE | TYPE_FLAGS_ANY | TYPE_FLAGS_NEVER)) !== 0) return Usefulness.Always;
    if ((flags & TYPE_FLAGS_TYPE_PARAMETER) !== 0) {
      // An unconstrained generic means `unknown`.
      const constraint = ty.getConstraint();
      if (constraint !== null) return this.collectToStringCertainty(constraint, walk);
      if (constraint === null && this.checkUnknown) return Usefulness.Sometimes;
      return Usefulness.Always;
    }
    if (this.ignoredTypeNames.length !== 0) {
      const symbol = ty.aliasSymbol() ?? ty.getSymbol();
      if (symbol !== null && this.isIgnored(symbol.getName())) {
        const file = symbol.file;
        const declarations = query(file, q => q.declarations(symbol.id));
        const symbolFile = symbol.file;
        const declarations2 = query(symbolFile, q => q.declarations(symbol.id));
        if (0 < declarations2.length) {
          const decl = TsNode.of(symbolFile, declarations2[0]);
          const kind = decl.kind();
          if (
            kind === SemaNodeKind.TypeAliasDeclaration ||
            kind === SemaNodeKind.InterfaceDeclaration ||
            kind === SemaNodeKind.ClassDeclaration
          ) {
            const children = query(decl.file, q => q.nodeChildren(decl.raw));
            if (children.some(x => TsNode.new(decl.file, decl.raw.file, x).kind() === SemaNodeKind.TypeParameter)) return Usefulness.Always;
          }
        }
      }
      if (matchesTypeOrBaseType(t => this.hasIgnoredName(t), ty)) return Usefulness.Always;
    }
    if (ty.isIntersection()) return collectIntersectionTypeCertainty(ty, t => this.collectToStringCertainty(t, walk));
    if (ty.isUnion()) return collectUnionTypeCertainty(ty, t => this.collectToStringCertainty(t, walk));
    if (ty.isTupleType() || ty.isArrayType()) {
      const isAlways = walk.isAlways.getBoolean(ty);
      if (isAlways === true) return Usefulness.Always;
      const assumed = walk.assumed;
      if (assumed !== null) {
        if (isAlways === false) {
          walk.foundNonAlways = true;
          return Usefulness.Always;
        }
        if (assumed.insert(ty)) walk.pending.push(ty);
        walk.reachedFrom.push([ty, walk.examining]);
        return Usefulness.Always;
      }
      if (isAlways === null && this.isAlwaysOnEveryPath(ty, walk)) return Usefulness.Always;
      const known = walk.known.get(ty);
      if (known !== null) return known;
      const revisitedBefore = walk.firstRevisited;
      walk.firstRevisited = null as usize | null;
      const wasCutOffBefore = walk.wasCutOff;
      walk.wasCutOff = false as boolean;
      const index = walk.visited.length;
      walk.visited.push(ty);
      const certainty = this.collectElementsCertainty(ty, walk);
      walk.visited.length > 0 ? walk.visited.pop() : null;
      const firstRevisited = walk.firstRevisited;
      const revisitedOuter = firstRevisited !== null && firstRevisited < index ? firstRevisited : null;
      if (revisitedOuter === null && !walk.wasCutOff) walk.known.insert(ty, certainty);
      walk.wasCutOff ||= wasCutOffBefore;
      walk.firstRevisited =
        revisitedBefore !== null && revisitedOuter !== null
          ? Math.min(revisitedBefore, revisitedOuter)
          : (revisitedBefore ?? revisitedOuter);
      return certainty;
    }
    const isToStringLike = isToStringLikeFromObject(ty);
    if (isToStringLike === null && this.checkUnknown && flags === TYPE_FLAGS_UNKNOWN) return Usefulness.Sometimes;
    if (isToStringLike === null || (isToStringLike !== null && !isToStringLike)) return Usefulness.Always;
    return Usefulness.Never;
  }

  /** tsgolint's `collectToStringCertainty`. */
  tsgolintCollectToStringCertainty(ty: Type, visited: Pinned<IdSet<Type>>, memo: Pinned<Certainties>): Usefulness {
    // A self-referencing array or tuple type isn't reported.
    if (visited.contains(ty)) return Usefulness.Always;
    const certainty = memo.known[0].get(ty);
    if (certainty !== null) return certainty;
    if (!isSafeToRecurse(init()) || !memo.resolving.insert(ty)) return Usefulness.Always;
    const certainty2 = this.tsgolintToStringCertainty(ty, visited, memo);
    memo.resolving.remove(ty);
    memo.known[0].insert(ty, certainty2);
    return certainty2;
  }

  tsgolintToStringCertainty(ty: Type, visited: Pinned<IdSet<Type>>, memo: Pinned<Certainties>): Usefulness {
    const flags = ty.flags();
    if ((flags & TYPE_FLAGS_TYPE_PARAMETER) !== 0) {
      // An unconstrained generic means `unknown`.
      const constraint = ty.getConstraint();
      if (constraint !== null) return this.tsgolintCollectToStringCertainty(constraint, visited, memo);
      if (constraint === null && this.checkUnknown) return Usefulness.Sometimes;
      return Usefulness.Always;
    }
    // These have no properties, and the `Boolean` type definition is missing `toString()`. Any other primitive
    // type's properties are checked: without `interface BigInt` in the lib, a `bigint` has `Object`'s.
    const always = TYPE_FLAGS_ANY | TYPE_FLAGS_NEVER | TYPE_FLAGS_NULL | TYPE_FLAGS_VOID_LIKE | TYPE_FLAGS_BOOLEAN_LIKE;
    if ((flags & always) !== 0) return Usefulness.Always;
    // The name is the type's text, so `Foo<string>` isn't `Foo`.
    if (this.ignoredTypeNames.length !== 0 && matchesTypeOrBaseType(t => this.hasIgnoredName(t), ty)) return Usefulness.Always;
    if (ty.isIntersection()) return collectIntersectionTypeCertainty(ty, t => this.tsgolintCollectToStringCertainty(t, visited, memo));
    if (ty.isUnion()) return tsgolintCollectUnionTypeCertainty(ty, t => this.tsgolintCollectToStringCertainty(t, visited, memo));
    if (ty.isTupleType() || ty.isArrayType()) {
      visited.insert(ty);
      const certainty = this.tsgolintCollectElementsCertainty(ty, visited, memo);
      visited.remove(ty);
      return certainty;
    }
    const isFallback = isFallbackOnObject(ty);
    if (isFallback !== null && isFallback) return Usefulness.Never;
    if (isFallback !== null && !isFallback) return Usefulness.Always;
    if (isFallback === null && this.checkUnknown && (flags & TYPE_FLAGS_UNKNOWN) !== 0) return Usefulness.Sometimes;
    return Usefulness.Always;
  }

  /** tsgolint's `collectTupleCertainty`, which visits every element, and `collectArrayCertainty`. */
  tsgolintCollectElementsCertainty(ty: Type, visited: Pinned<IdSet<Type>>, memo: Pinned<Certainties>): Usefulness {
    if (!ty.isTupleType()) {
      const elemType = ty.getNumberIndexType();
      if (elemType !== null) return this.tsgolintCollectToStringCertainty(elemType, visited, memo);
      return Usefulness.Always;
    }
    let hasNever: boolean = false;
    let hasSometimes: boolean = false;
    const iterator = pinned(ty.getTypeArguments().intoIter());
    for (let t = iterator.next(); t !== null; t = iterator.next()) {
      const certainty = this.tsgolintCollectToStringCertainty(t, visited, memo);
      hasNever ||= certainty === Usefulness.Never;
      hasSometimes ||= certainty === Usefulness.Sometimes;
    }
    if (hasNever) return Usefulness.Never;
    if (!hasNever && hasSometimes) return Usefulness.Sometimes;
    return Usefulness.Always;
  }

  /** tsgolint's `collectJoinCertainty`. */
  tsgolintCollectJoinCertainty(ty: Type, memo: Pinned<Certainties>): Usefulness {
    const certainty = memo.known[1].get(ty);
    if (certainty !== null) return certainty;
    if (!isSafeToRecurse(init())) return Usefulness.Always;
    let certainty2: Usefulness;
    if (ty.isUnion()) certainty2 = tsgolintCollectUnionTypeCertainty(ty, t => this.tsgolintCollectJoinCertainty(t, memo));
    else if (ty.isIntersection()) certainty2 = collectIntersectionTypeCertainty(ty, t => this.tsgolintCollectJoinCertainty(t, memo));
    else if (ty.isTupleType() || ty.isArrayType()) certainty2 = this.tsgolintCollectElementsCertainty(ty, pinned(IdSet.new<Type>()), memo);
    else certainty2 = Usefulness.Always;
    memo.known[1].insert(ty, certainty2);
    return certainty2;
  }

  static report(node: Expr, message: Message, certainty: Usefulness, cx: Pinned<Cx<NoBaseToString, Pinned<Certainties>>>): void {
    let certainty2: string;
    switch (certainty) {
      case Usefulness.Always:
        return;
      case Usefulness.Never:
        certainty2 = "will";
        break;
      default:
        certainty2 = "may";
        break;
    }
    // oxlint's span and name include the parentheses around it.
    let reportSpan: Span;
    let name: Bytes;
    if (cx.base.file.language.isOxlint) {
      reportSpan = node.outerSpan();
      name = slice(cx.base.file, node.outerSpan());
    } else {
      reportSpan = node.span();
      name = node.text();
    }
    cx.report(reportSpan, message).data("name", name).data("certainty", certainty2).drop();
  }

  checkExpression(node: Expr, ty: Type | null, cx: Pinned<Cx<NoBaseToString, Pinned<Certainties>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    // tsgolint's `IsLiteralExpression` is false for a literal in parentheses.
    if (isLiteral(node) && !(isOxlint && node.isParenthesized())) return;
    const ty2 = ty ?? node.ty();
    if (isOxlint) {
      const certainty = this.tsgolintCollectToStringCertainty(ty2, pinned(IdSet.new<Type>()), cx.state);
      NoBaseToString.report(node, BASE_TO_STRING, certainty, cx);
      return;
    }
    if (ty2.hasFlags(TYPE_FLAGS_PRIMITIVE | TYPE_FLAGS_ANY | TYPE_FLAGS_NEVER)) return;
    const to = cx.state.known[0].ids.getOrInsertWithVec(ty2.id, () => {
      return this.collectToStringCertainty(ty2, pinned(Walk.default()));
    });
    const certainty = aimed<Usefulness>(to);
    NoBaseToString.report(node, BASE_TO_STRING, certainty, cx);
  }

  checkAddition(node: Expr, cx: Pinned<Cx<NoBaseToString, Pinned<Certainties>>>): void {
    const kind = node.kind();
    let left: Expr;
    let right: Expr;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
      const { left: left2, right: right2 } = kind;
      left = left2;
      right = right2;
    } else if (kind.kind === ExprKindTag.Assign && kind.op !== 255 && (kind.op as BinOp) === BinOp.Add) {
      const { target, value } = kind;
      left = target;
      right = value;
    } else {
      return;
    }
    const leftType = left.ty();
    const rightType = right.ty();
    if (hasTypeNameString(leftType)) {
      this.checkExpression(right, rightType, cx);
      return;
    }
    if (left.tag() !== ExprTag.PrivateIdentifier && hasTypeNameString(rightType)) this.checkExpression(left, leftType, cx);
  }

  checkCall(node: Expr, cx: Pinned<Cx<NoBaseToString, Pinned<Certainties>>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    const callee = call.callee();
    const isOxlint = cx.base.file.language.isOxlint;
    // For tsgolint a parenthesized callee is a `ParenthesizedExpression`, which it doesn't look into.
    if (isOxlint && callee.isParenthesized()) return;
    const calleeKind = callee.kind();
    let object: Expr;
    let property: Name;
    switch (calleeKind.kind) {
      case ExprKindTag.Ident: {
        const name = calleeKind.value;
        // `isBuiltInStringCall`
        if (name.is("String")) {
          const argument = call.args().first(Expr);
          if (argument !== null && argument.tag() !== ExprTag.Spread) {
            const isBuiltIn = isOxlint
              ? hasTypeOfStringConstructor(callee)
              : !isLiteral(argument) &&
                callee.symbol() === null &&
                nodeScope({ kind: NodeKind.Expr, value: node }).resolveName(name) === null;
            if (isBuiltIn) this.checkExpression(argument, null, cx);
          }
        }
        return;
      }
      case ExprKindTag.Dot: {
        const { obj, name } = calleeKind;
        object = obj;
        property = name.name;
        break;
      }
      case ExprKindTag.Index: {
        const obj = calleeKind.obj;
        const name = calleeKind.index.asIdent();
        if (name !== null && !isOxlint) {
          // tsgolint only looks at a `PropertyAccessExpression`.
          object = obj;
          property = name;
        } else {
          return;
        }
        break;
      }
      default:
        return;
    }
    const bytes = property.bytes();
    let isJoin: boolean;
    if (isText(bytes, "join")) isJoin = true;
    else if (isText(bytes, "toLocaleString") || isText(bytes, "toString")) isJoin = false;
    else return;
    // `(a?.join)()` calls a `ChainExpression`.
    if (callee.isChainRoot()) return;
    if (isJoin) {
      const ty = getConstrainedTypeAtLocation(object);
      let certainty: Usefulness;
      if (isOxlint) {
        certainty = this.tsgolintCollectJoinCertainty(ty, cx.state);
      } else {
        const to = cx.state.known[1].ids.getOrInsertWithVec(ty.id, () => {
          return this.collectJoinCertainty(ty, pinned(Walk.default()));
        });
        certainty = aimed(to);
      }
      NoBaseToString.report(object, BASE_ARRAY_JOIN, certainty, cx);
      return;
    }
    this.checkExpression(object, null, cx);
  }

  checkTemplateLiteral(node: Expr, cx: Pinned<Cx<NoBaseToString, Pinned<Certainties>>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Template) return;
    const template = kind.value;
    const expressions = template.getExprs();
    // tsgolint checks the parent, which is the `ParenthesizedExpression` if the template is a parenthesized tag.
    if (expressions.isEmpty(Expr)) return;
    const parent = node.parent();
    if (
      parent.kind === NodeKind.Expr &&
      parent.value.tag() === ExprTag.TaggedTemplate &&
      !(cx.base.file.language.isOxlint && node.isParenthesized())
    )
      return;
    for (const expression of expressions.each(Expr)) this.checkExpression(expression, null, cx);
  }

  static new(options: Lasting<Json[]>): NoBaseToString {
    const options2 = optionsObject(options, 0);
    const has2 = objectHas(options2, "ignoredTypeNames");
    let ignoredTypeNames: Pinned<Vec<Pinned<Buf>>>;
    if (has2) {
      const names = objectStrings(options2, "ignoredTypeNames").all();
      ignoredTypeNames = mappedList<string, Pinned<Buf>>(names, item => Buf.ofText(item));
    } else {
      const all: Lasting<string[]> = ["Error", "RegExp", "URL", "URLSearchParams"];
      ignoredTypeNames = mappedList<string, Pinned<Buf>>(all, item => Buf.ofText(item));
    }
    const ignoresNameWithBracket = ignoredTypeNames.all().some(x => containsChar(x.bytes(), ch("[")));
    const checkUnknown = objectBoolOr(options2, "checkUnknown", false);
    return new NoBaseToString(ignoredTypeNames, ignoresNameWithBracket, checkUnknown);
  }

  narrow(file: File): On {
    if (file.language.isOxlint) return On.new().withEnter(nodeTagsExprs(newNodeTags(), ON_TABLE_4));
    return On.new().withExprs(ON_TABLE_4);
  }

  start(given: File): Pinned<Certainties> | null {
    return Certainties.default();
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoBaseToString, Pinned<Certainties>>>): void {
    switch (node.tag()) {
      case ExprTag.Binary:
      case ExprTag.Assign:
        this.checkAddition(node, cx);
        return;
      case ExprTag.Call:
        this.checkCall(node, cx);
        return;
      case ExprTag.Template:
        this.checkTemplateLiteral(node, cx);
        return;
      default:
        return;
    }
  }

  enter(node: WalkNode, cx: Pinned<Cx<NoBaseToString, Pinned<Certainties>>>): void {
    "use inline";
    if (node.kind === NodeKind.Expr) {
      const node2 = node.value;
      this.onExpr(node2, cx);
    }
  }
}

const BASE_ARRAY_JOIN: Message = Message.new(
  "baseArrayJoin",
  "Using `join()` for {{name}} {{certainty}} use Object's default stringification format ('[object Object]') when stringified.",
);

const BASE_TO_STRING: Message = Message.new(
  "baseToString",
  "'{{name}}' {{certainty}} use Object's default stringification format ('[object Object]') when stringified.",
);

export const enum Usefulness {
  Always,
  Never,
  Sometimes,
}

/** State for computing one expression's certainty. */
class Walk implements Value {
  constructor(
    /** The array and tuple types currently being examined. */
    readonly visited: Inline<Pinned<Vec<Type>>>,
    /** Cached results of `NoBaseToString.isAlwaysOnEveryPath` for array and tuple types. */
    readonly isAlways: Inline<Pinned<IdMap<Type, boolean>>>,
    /** Set while `isAlwaysOnEveryPath` runs: the array and tuple types it has reached. */
    public assumed: Pinned<IdSet<Type>> | null,
    /** Those of them that still have to be examined. */
    readonly pending: Inline<Pinned<Vec<Type>>>,
    /** The one being examined. */
    public examining: Type | null,
    /** Each type it reached, paired with the type it was reached from. */
    readonly reachedFrom: Inline<Pinned<Vec<[Type, Type | null]>>>,
    /** True if something wasn't `Usefulness.Always` since `examining` was started. */
    public foundNonAlways: boolean,
    /**
     * The result for an array or tuple type, if it doesn't depend on what was in `visited`. Without this cache, a
     * `[T, T]` of a `[U, U]` of .. is examined two to the power of the depth times.
     */
    readonly known: Inline<Pinned<IdMap<Type, Usefulness>>>,
    /** The lowest index in `visited` that was reached again since the current type was started. */
    public firstRevisited: usize | null,
    /** True if the stack ran out of room since then. Upstream overflows its stack. */
    public wasCutOff: boolean,
  ) {}

  static default(): Walk {
    "use inline";
    return new Walk(
      /* visited */ new Vec<Type>(64),
      /* isAlways */ IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      /* assumed */ null,
      /* pending */ new Vec<Type>(),
      /* examining */ null,
      /* reachedFrom */ new Vec<[Type, Type | null]>(),
      /* foundNonAlways */ false,
      /* known */ IdMap.default(() => HashMap.default2<u32, Usefulness, typeof ManualsOfU32>(ManualsOfU32)),
      /* firstRevisited */ null,
      /* wasCutOff */ false,
    );
  }
}

/**
 * Cached results per expression type, separately for `join()`. tsgolint caches every type for the whole file, so for
 * it these are its `toStringMemo` and `joinMemo`.
 */
export class Certainties implements Value {
  constructor(
    /** Index 1 is for `join()`. */
    public known: [Pinned<IdMap<Type, Usefulness>>, Pinned<IdMap<Type, Usefulness>>],
    /** tsgolint's `resolving`: the types whose `toStringMemo` entry is being computed. */
    readonly resolving: Inline<Pinned<IdSet<Type>>>,
  ) {}

  moved(): Certainties {
    return new Certainties(this.known, this.resolving.moved());
  }

  static default(): Certainties {
    "use inline";
    return new Certainties(
      [
        IdMap.default(() => HashMap.default2<u32, Usefulness, typeof ManualsOfU32>(ManualsOfU32)),
        IdMap.default(() => HashMap.default2<u32, Usefulness, typeof ManualsOfU32>(ManualsOfU32)),
      ],
      IdSet.default(),
    );
  }
}

/** tsgolint's `isBuiltInStringCall` checks the callee's type, not what its scope declares. */
function hasTypeOfStringConstructor(callee: Expr): boolean {
  "use inline";
  const ty = callee.ty();
  return isBuiltinSymbolLike(ty, "String", strIncludes) || isBuiltinSymbolLike(ty, "StringConstructor", strIncludes);
}

/** `getTypeName(checker, type) === 'string'` */
function hasTypeNameString(ty: Type): boolean {
  const flags = ty.flags();
  const holds =
    (flags & TYPE_FLAGS_STRING_LIKE) !== 0 ||
    ((flags & (TYPE_FLAGS_TYPE_PARAMETER | TYPE_FLAGS_UNION_OR_INTERSECTION)) !== 0 &&
      holdsFor(pinned(getTypeName(ty)), buffer => isText(buffer.bytes(), "string")));
  return holds;
}

function collectUnionTypeCertainty(ty: Type, collectSubTypeCertainty: (a: Type) => Usefulness): Usefulness {
  let isNever: boolean = true;
  let isAlways: boolean = true;
  const iterator = pinned(ty.types().intoIter());
  for (let t = iterator.next(); t !== null; t = iterator.next()) {
    switch (collectSubTypeCertainty(t)) {
      case Usefulness.Never:
        isAlways = false;
        break;
      case Usefulness.Always:
        isNever = false;
        break;
      default:
        return Usefulness.Sometimes;
    }
  }
  if (isNever) return Usefulness.Never;
  if (!isNever && isAlways) return Usefulness.Always;
  return Usefulness.Sometimes;
}

/** tsgolint's `collectUnionTypeCertainty` visits every constituent, because each one's result is cached. */
function tsgolintCollectUnionTypeCertainty(ty: Type, collectSubTypeCertainty: (a: Type) => Usefulness): Usefulness {
  let allNever: boolean = true;
  let allAlways: boolean = true;
  const iterator = pinned(ty.types().intoIter());
  for (let t = iterator.next(); t !== null; t = iterator.next()) {
    const certainty = collectSubTypeCertainty(t);
    allNever &&= certainty === Usefulness.Never;
    allAlways &&= certainty === Usefulness.Always;
  }
  if (allNever) return Usefulness.Never;
  if (!allNever && allAlways) return Usefulness.Always;
  return Usefulness.Sometimes;
}

function collectIntersectionTypeCertainty(ty: Type, collectSubTypeCertainty: (a: Type) => Usefulness): Usefulness {
  const iterator = pinned(ty.types().iter());
  let found: boolean = false;
  for (let subType = iterator.next(); subType !== null; subType = iterator.next()) {
    if (collectSubTypeCertainty(subType) === Usefulness.Always) {
      found = true;
      break;
    }
  }
  if (found) return Usefulness.Always;
  return Usefulness.Never;
}

/** `[Symbol.toPrimitive](): T` in an interface or a type literal. */
function isSymbolToPrimitiveMethod(node: TsNode): boolean {
  if (node.kind() !== SemaNodeKind.MethodSignature) return false;
  const nodeName = node.getName();
  const tsNode = nodeName !== null && nodeName.kind() === SemaNodeKind.ComputedPropertyName ? nodeName : null;
  const access = tsNode !== null ? tsNode.expression() : null;
  if (!(access !== null && access.kind() === SemaNodeKind.PropertyAccessExpression)) return false;
  const object = access.expression();
  const name = access.getName();
  if (!(object !== null && name !== null)) return false;
  const holds = object.kind() === SemaNodeKind.Identifier && isText(object.text(), "Symbol");
  return (
    holds &&
    name.kind() === SemaNodeKind.Identifier &&
    isText(name.text(), "toPrimitive") &&
    isSymbolFromDefaultLibrary_OptionTsSymbol(object.getSymbolAtLocation())
  );
}

/** True if it's a member of `interface Object`. */
function isDeclaredOnObject(declaration: TsNode): boolean {
  const parent = declaration.parent();
  return (
    parent !== null &&
    parent.kind() === SemaNodeKind.InterfaceDeclaration &&
    isSomeAnd(parent.getName(), name => isText(name.text(), "Object"))
  );
}

/** `null` if the type has none of the methods. */
function isToStringLikeFromObject(ty: Type): boolean | null {
  // An explicit `[Symbol.toPrimitive]` declaration is always user-defined.
  const wellKnownSymbolPropertyOfType = getWellKnownSymbolPropertyOfType(ty, "toPrimitive");
  const node = wellKnownSymbolPropertyOfType !== null ? wellKnownSymbolPropertyOfType.valueDeclaration() : null;
  if (node !== null && isSymbolToPrimitiveMethod(node)) return false;
  return isFallbackOnObject(ty);
}

/**
 * True if the methods that type coercion uses are all declared on `Object` itself. `null` if the type has none of
 * them.
 */
function isFallbackOnObject(ty: Type): boolean | null {
  let foundFallbackOnObject: boolean = false;
  const all: Lasting<string[]> = ["toLocaleString", "toString", "valueOf"];
  for (const propertyName of all) {
    const candidate = ty.getProperty(bytesNear(propertyName));
    if (candidate === null) continue;
    const file = candidate.file;
    const declarations = query(file, q => q.declarations(candidate.id));
    let declarations2 = mappedList<NodeRef, TsNode>(declarations, item => TsNode.of(file, item)).all();
    if (declarations2.length === 0) continue;
    let found: boolean = true;
    for (;;) {
      const left = declarations2;
      if (left.length === 0) break;
      declarations2 = subarray(left, 1);
      if (!isDeclaredOnObject(left[0])) {
        found = false;
        break;
      }
    }
    if (!found) return false;
    foundFallbackOnObject = true;
  }
  return foundFallbackOnObject ? true : null;
}
