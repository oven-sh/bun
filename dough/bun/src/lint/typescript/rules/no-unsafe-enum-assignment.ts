"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isSame } from "../../../../rust/bytes.ts";
import { Vec, pinned, vecCopied, vecOf } from "../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { sortSliceUnstableByKey, sortSliceUnstable_VecU8 } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfTyTypeAndTyType, OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";
import { FnBodyKind, type Member, type Param, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Pat, PatElem, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind as LintRuleKind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { IdMap, IdSet } from "../../types/id-set.ts";
import { TsNode } from "../../types/node.ts";
import { TsSymbol } from "../../types/symbol.ts";
import { unionConstituents } from "../../types/tsutils.ts";
import { type Type, tupleTargetHasRestElement } from "../../types/ty.ts";
import { isNumberLike, isStringLike } from "../../types/utils/base-type-utils.ts";
import { getEnumTypes, getEnumValueType } from "../../types/utils/enum-utils.ts";
import { FunctionSignature } from "../../types/utils/function-signature.ts";
import { getTypeFlags } from "../../types/utils/type-flag-utils.ts";
import { getStaticMemberAccessValue, memberAccessValueAsString } from "../../utils/ts-utils/member-access.ts";
import { getParentFunctionNode } from "../../utils/ts-utils/nodes.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { query } from "../../../model/lint/ast.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { TYPE_FLAGS_INSTANTIABLE, TYPE_FLAGS_NUMBER, type TypeFlags } from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag, FLAGS_ABSTRACT, MemberKind, PropKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind } from "../../../sema/node.ts";

/** Disallow assigning non-enum values to enum typed locations. */
export class NoUnsafeEnumAssignment implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unsafe-enum-assignment", LintRuleKind.Problem).withPresets(PRESETS_STRICT_TYPE_CHECKED).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return NO_UNSAFE_ENUM_ASSIGNMENT_ON;
  }

  static new(given: Lasting<Json[]>): NoUnsafeEnumAssignment {
    return new NoUnsafeEnumAssignment();
  }

  narrow(file: File): On {
    "use inline";
    if (file.hasExprs([ExprTag.Jsx])) return NO_UNSAFE_ENUM_ASSIGNMENT_ON.copy();
    return WITHOUT_JSX.copy();
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>): void {
    const tag = node.tag();
    cx.state.defersReports = tag === ExprTag.Assign || tag === ExprTag.Unary || tag === ExprTag.As;
    switch (node.tag()) {
      case ExprTag.Fn: {
        // Handled as an expression so that it's visited before its body. Both can be reported at the same location,
        // and ESLint reports the arrow function first.
        const kind = node.kind();
        if (kind.kind === ExprKindTag.Fn) {
          const func = kind.value;
          const body = func.body();
          if (body.kind === FnBodyKind.Expr) {
            const body2 = body.value;
            checkReturn(cx, body2, body2.span());
          }
        }
        break;
      }
      case ExprTag.Assign:
        // This includes a default in a destructuring assignment's target, which upstream treats the same way.
        checkAssignmentExpression(cx, node);
        break;
      case ExprTag.Unary: {
        const kind = node.kind();
        if (
          kind.kind === ExprKindTag.Unary &&
          (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec)
        ) {
          checkMutation(cx, kind.operand, node);
        }
        break;
      }
      case ExprTag.Call:
      case ExprTag.New:
      case ExprTag.TaggedTemplate:
        checkArguments(cx, node);
        break;
      case ExprTag.Index:
        checkComputedMember(cx, node);
        break;
      case ExprTag.As: {
        // `e as const` has the same type as `e`.
        const kind = node.kind();
        if (kind.kind === ExprKindTag.As) {
          const { expr, ty } = kind;
          checkAssignment(cx, () => ty.ty(), expr, node.span(), UNSAFE_ENUM_ASSERTION);
        }
        break;
      }
      case ExprTag.Array:
      case ExprTag.Object:
        // Whether a literal is reported depends on what's reported around it, so that's decided at the end, from
        // the outside in.
        // In JavaScript a property can get its own type from a JSDoc comment.
        if (!node.isAssignmentTarget() && (cx.base.file.isJs || node.contextualType() !== null)) checkLiteral(cx, node, false);
        break;
    }
    cx.state.defersReports = false;
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>): void {
    "use inline";
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Return && kind.value !== null) {
      const argument = kind.value;
      checkReturn(cx, argument, statement.span());
    }
  }

  onPat(pattern: Pat, cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>): void {
    const kind = pattern.kind();
    if (kind.kind === PatKindTag.Object) {
      const properties = kind.value;
      for (const property of properties.each(PatProp)) {
        const right = property.default();
        if (right !== null) {
          const left = property.value();
          const node = Span.new(left.span().start, property.span().end);
          checkAssignment(cx, () => left.ty(), right, node, UNSAFE_ENUM_ASSIGNMENT);
        }
      }
      return;
    }
    if (kind.kind === PatKindTag.Array) {
      const elements = kind.value;
      for (const element of elements.each(PatElem)) {
        const left = element.pat();
        const right = element.default();
        if (left !== null && right !== null) checkAssignment(cx, () => left.ty(), right, element.span(), UNSAFE_ENUM_ASSIGNMENT);
      }
    }
  }

  onMember(member: Member, cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>): void {
    checkClassMember(cx, member);
  }

  onProp(attribute: Prop, cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>): void {
    if (attribute.isJsxAttribute() && attribute.kind() !== PropKind.Spread) {
      const value = attribute.value();
      if (value !== null && value.jsxContainerSpan() !== null && !value.isMissing()) {
        checkAssignment(cx, () => value.contextualType(), value, value.span(), UNSAFE_ENUM_ASSIGNMENT);
      }
    }
  }

  onParam(param: Param, cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>): void {
    const right = param.default();
    if (right !== null) {
      const node = param.spanWithoutModifiers();
      checkAssignment(cx, () => param.pat().ty(), right, node, UNSAFE_ENUM_ASSIGNMENT);
    }
  }

  onVarDecl(declarator: VarDecl, cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>): void {
    const init = declarator.init();
    if (init !== null) checkAssignment(cx, () => declarator.pat().ty(), init, declarator.span(), UNSAFE_ENUM_ASSIGNMENT);
  }

  finish(cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>): void {
    const pending = pinned(cx.state.pending.taken());
    sortSliceUnstableByKey(pending.all(), literal => literal.spannedSpan().start, u32Cmp);
    for (const literal of pending.all()) if (!cx.state.checkedNodes.contains(literal)) checkLiteral(cx, literal, true);
    const spans = cx.state.deferredReports.taken().all();
    for (const [node, message, enumNames] of spans) cx.report(node, message).data("enumNames", enumNames).drop();
  }
}

const UNSAFE_ENUM_ACCESS: Message = Message.new(
  "unsafeEnumAccess",
  "The computed key used here does not have a shared enum type with the expected enum {{enumNames}}.",
);

const UNSAFE_ENUM_ARGUMENT: Message = Message.new(
  "unsafeEnumArgument",
  "The argument passed here does not have a shared enum type with the expected enum {{enumNames}}.",
);

const UNSAFE_ENUM_ASSERTION: Message = Message.new(
  "unsafeEnumAssertion",
  "The value asserted here does not have a shared enum type with the expected enum {{enumNames}}.",
);

const UNSAFE_ENUM_ASSIGNMENT: Message = Message.new(
  "unsafeEnumAssignment",
  "The value assigned here does not have a shared enum type with the expected enum {{enumNames}}.",
);

const UNSAFE_ENUM_MUTATION: Message = Message.new(
  "unsafeEnumMutation",
  "This mutation can produce a value outside of the expected enum {{enumNames}}.",
);

const UNSAFE_ENUM_RETURN: Message = Message.new(
  "unsafeEnumReturn",
  "The value returned here does not have a shared enum type with the expected enum {{enumNames}}.",
);

const MAXIMUM_DEPTH: u32 = 5;

export class State implements Value {
  constructor(
    /** The array and object literals inside a reported value. They aren't reported again element by element. */
    readonly checkedNodes: Inline<Pinned<IdSet<Expr>>>,
    /** The array and object literals that have something to report, unless they turn out to be in `checkedNodes`. */
    readonly pending: Inline<Pinned<Vec<Expr>>>,
    /** True if the node being checked is an assignment, a mutation or an assertion. */
    public defersReports: boolean,
    /**
     * Deferred reports about those nodes, with the enum names. Such a node can also be reported at the same location
     * as part of an enclosing node. ESLint puts that report first, and for a part of a literal it's only known at the
     * end.
     */
    readonly deferredReports: Inline<Pinned<Vec<[Span, Message, Pinned<Buf>]>>>,
    readonly types: Inline<Pinned<TypeCache>>,
    /** Caches `describeEnumTypes` of a single type. */
    readonly descriptions: Inline<Pinned<IdMap<Type, Pinned<Buf>>>>,
  ) {}

  moved(): State {
    return new State(
      this.checkedNodes.moved(),
      this.pending.moved(),
      this.defersReports,
      this.deferredReports.moved(),
      this.types.moved(),
      this.descriptions.moved(),
    );
  }

  static default(): State {
    "use inline";
    return new State(
      /* checkedNodes */ IdSet.default(),
      /* pending */ new Vec<Expr>(),
      /* defersReports */ false,
      /* deferredReports */ new Vec<[Span, Message, Pinned<Buf>]>(),
      /* types */ TypeCache.default(),
      /* descriptions */ IdMap.default(() => HashMap.default2<u32, Pinned<Buf>, typeof ManualsOfU32>(ManualsOfU32)),
    );
  }
}

function getConstraintType(ty: Type): Type {
  return ty.getBaseConstraintOfType() ?? ty;
}

/**
 * True for `any`, `unknown`, `never`, `object` and non-enum primitive types only. The members of `String`, `Number`
 * and the like don't involve enums, so nothing mismatches it.
 */
function isWithoutEnums(ty: Type): boolean {
  "use inline";
  const other = getTypeFlags(ty);
  return (PLAIN & other) >>> 0 === other;
}

const PLAIN: TypeFlags = 0xc67fff;

function hasSharedEnumType(ty: Type, expectedEnumTypes: Lasting<Type[]>): boolean {
  "use inline";
  const typeEnumTypes = pinned(getEnumTypes(ty));
  return expectedEnumTypes.some(x => typeEnumTypes.all().some(other => other.eq2(x)));
}

function isMismatchedEnumAssignmentTypes(senderType: Type, receiverType: Type): boolean {
  const receiverTypeParts = unionConstituents(receiverType);
  let receivesNumbers: boolean = false;
  let receivesStrings: boolean = false;
  const iterator = pinned(receiverTypeParts.intoIter());
  for (let receiverTypePart = iterator.next(); receiverTypePart !== null; receiverTypePart = iterator.next()) {
    const valueType = getEnumValueType(receiverTypePart);
    if (valueType !== null && valueType === TYPE_FLAGS_NUMBER) receivesNumbers = true;
    else if (valueType !== null) receivesStrings = true;
  }
  if (!receivesNumbers && !receivesStrings) return false;
  const receiverEnumTypes = pinned(getEnumTypes(receiverType));
  // const fruit: Fruit = 1;
  // const fruit: Fruit = Fruit.Apple;
  // const fruitOrNumber: Fruit | number = 1;
  const iterator2 = pinned(unionConstituents(senderType).iter());
  let found: boolean = false;
  for (let senderTypePart = iterator2.next(); senderTypePart !== null; senderTypePart = iterator2.next()) {
    if (
      ((receivesNumbers && isNumberLike(senderTypePart)) || (receivesStrings && isStringLike(senderTypePart))) &&
      !hasSharedEnumType(senderTypePart, receiverEnumTypes.all())
    ) {
      const iterator = pinned(receiverTypeParts.iter());
      let holds: boolean = false;
      for (let receiverTypePart = iterator.next(); receiverTypePart !== null; receiverTypePart = iterator.next()) {
        if (pinned(getEnumTypes(receiverTypePart)).length === 0 && senderTypePart.isAssignableTo(receiverTypePart)) {
          holds = true;
          break;
        }
      }
      if (!holds) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/** Per-type results, cached while the file is linted. */
class TypeCache implements Value {
  constructor(
    readonly genericTypes: Inline<Pinned<IdMap<Type, boolean>>>,
    readonly topLevelMismatches: Inline<Pinned<HashMap<[Type, Type], boolean, typeof OfTyTypeAndTyType>>>,
    /** The pairs the current comparison has visited. Without it, recursive types would be visited endlessly. */
    readonly visited: Inline<Pinned<HashSet<[Type, Type], typeof OfTyTypeAndTyType>>>,
  ) {}

  moved(): TypeCache {
    return new TypeCache(this.genericTypes.moved(), this.topLevelMismatches.moved(), this.visited.moved());
  }

  static default(): TypeCache {
    "use inline";
    return new TypeCache(
      IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      HashMap.default2(OfTyTypeAndTyType),
      HashSet.default2(OfTyTypeAndTyType),
    );
  }

  isGenericType(this: Pinned<TypeCache>, ty: Type): boolean {
    const generic = this.genericTypes.getBoolean(ty);
    if (generic !== null) return generic;
    // Iterative, because a chain of aliases makes a type as deep as the file is long. `open` holds the types being
    // walked, each with its remaining parts.
    const open = pinned(new Vec<[Type, Lasting<Type[]>]>());
    let entered = ty;
    for (;;) {
      const generic = entered.hasFlags(TYPE_FLAGS_INSTANTIABLE);
      this.genericTypes.insert(entered, generic);
      if (generic) break;
      const iterator = pinned(entered.types().iter());
      const tyIterator = pinned(entered.aliasTypeArguments().intoIter());
      const iterator2 = pinned(entered.getTypeArguments().intoIter());
      const all = pinned(new Vec<Type>());
      for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
      for (let next = tyIterator.next(); next !== null; next = tyIterator.next()) all.push(next);
      for (let next = iterator2.next(); next !== null; next = iterator2.next()) all.push(next);
      open.push([entered, all.all()]);
      // Find the next part that isn't cached yet.
      for (;;) {
        const last = open.length - 1;
        if (open.length === 0) return false;
        const left = open.room[last][1];
        if (left.length > 0) open.room[last] = [open.room[last][0], subarray(left, 1)];
        let type2: [Type, boolean | null] | null;
        if (left.length > 0) {
          const part = left[0];
          type2 = [part, this.genericTypes.getBoolean(part)];
        } else {
          type2 = null;
        }
        if (type2 === null) {
          if (open.length > 0) open.pop();
        } else if (!(type2 !== null && type2[1] !== null && !type2[1])) {
          if (type2 !== null && type2[1] === null) {
            entered = type2[0];
            break;
          }
          const types = open.all();
          for (const [key] of types) this.genericTypes.insert(key, true);
          return true;
        }
      }
    }
    const all = open.all();
    for (const [key] of all) this.genericTypes.insert(key, true);
    return true;
  }

  hasEnumAssignmentMismatch(this: Pinned<TypeCache>, senderType: Type, receiverType: Type): boolean {
    if (senderType.eq2(receiverType) || isWithoutEnums(receiverType)) return false;
    const x = this.topLevelMismatches.lookUp([senderType, receiverType]);
    if (x !== undefined) {
      const mismatch = x;
      return mismatch;
    }
    this.visited.places.clear();
    this.visited.all.length = 0;
    const mismatch = this.hasDeepEnumAssignmentMismatch(senderType, receiverType, 0, false);
    this.topLevelMismatches.insert([senderType, receiverType], mismatch);
    return mismatch;
  }

  hasDeepEnumAssignmentMismatch(
    this: Pinned<TypeCache>,
    senderType: Type,
    receiverType: Type,
    depth: u32,
    withinGenericMembers: boolean,
  ): boolean {
    if (depth > MAXIMUM_DEPTH) return false;
    const senderType2 = getConstraintType(senderType);
    const receiverType2 = getConstraintType(receiverType);
    if (senderType2.eq2(receiverType2) || isWithoutEnums(receiverType2) || !this.visited.insert([senderType2, receiverType2])) return false;
    if (isMismatchedEnumAssignmentTypes(senderType2, receiverType2)) return true;
    // Set<number> -> Set<Fruit>
    const senderTypeArguments = senderType2.getTypeArguments();
    const receiverTypeArguments = receiverType2.getTypeArguments();
    if (senderTypeArguments.len() === receiverTypeArguments.len()) {
      const iterator = pinned(senderTypeArguments.iter());
      const iterator2 = pinned(receiverTypeArguments.intoIter());
      const all = pinned(new Vec<Type>());
      for (let next = iterator2.next(); next !== null; next = iterator2.next()) all.push(next);
      const types = all.all();
      let found: boolean = false;
      let count = 0;
      for (let sender = iterator.next(); sender !== null; sender = iterator.next()) {
        if (count >= types.length) break;
        const i = count++;
        const receiver = types[i];
        if (this.hasDeepEnumAssignmentMismatch(sender, receiver, (depth + 1) >>> 0, withinGenericMembers)) {
          found = true;
          break;
        }
      }
      if (found) return true;
    }
    // Members of generic types can instantiate ever-larger generic types.
    const generic = this.isGenericType(senderType2) || this.isGenericType(receiverType2);
    if (generic && withinGenericMembers) return false;
    const withinGenericMembers2 = generic || withinGenericMembers;
    // [number, Fruit] -> Fruit[]
    const sender = senderType2.getNumberIndexType();
    const receiver = receiverType2.getNumberIndexType();
    if (
      sender !== null &&
      receiver !== null &&
      this.hasDeepEnumAssignmentMismatch(sender, receiver, (depth + 1) >>> 0, withinGenericMembers2)
    )
      return true;
    // { fruit: number } -> { fruit: Fruit }
    const self = receiverType2.getProperties();
    const file = self.file;
    return self.ids.some(x => {
      const receiverProperty = TsSymbol.new(file, x);
      const senderProperty = senderType2.getProperty(receiverProperty.getName());
      return (
        senderProperty !== null &&
        this.hasDeepEnumAssignmentMismatch(senderProperty.getType(), receiverProperty.getType(), (depth + 1) >>> 0, withinGenericMembers2)
      );
    });
  }
}

/** `[Fruit, Set<Vegetable>]` is `'Fruit', 'Vegetable'`. */
function describeEnumTypes(types: Lasting<Type[]>): Buf {
  const enumNames = pinned(new Vec<Pinned<Buf>>());
  const enumTypes = pinned(IdSet.new<Type>());
  const visited = pinned(IdSet.new<Type>());
  const pending = pinned(vecCopied(types));
  while (pending.length > 0) {
    const ty = pending.pop();
    const constrainedType = getConstraintType(ty);
    if (!visited.insert(constrainedType)) continue;
    // `getEnumTypes` returns one entry per enum member.
    for (const item of getEnumTypes(constrainedType).all()) {
      if (!enumTypes.insert(item)) continue;
      enumNames.push(item.toText());
    }
    const iterator = pinned(constrainedType.getTypeArguments().intoIter());
    for (let next = iterator.next(); next !== null; next = iterator.next()) pending.push(next);
    const numberIndexType = constrainedType.getNumberIndexType();
    if (numberIndexType !== null) pending.push(numberIndexType);
    const self = constrainedType.getProperties();
    const file = self.file;
    for (const id of self.ids) pending.push(TsSymbol.new(file, id).getType());
  }
  sortSliceUnstable_VecU8(enumNames.all());
  enumNames.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  const description = pinned(new Buf());
  for (const enumName of enumNames.all()) {
    if (description.length !== 0) description.addShort(0x202cn, 2);
    description.push(ch("'"));
    description.add(enumName.bytes());
    description.push(ch("'"));
  }
  return description.moved();
}

function report(cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>, node: Span, message: Message, receiverTypes: Lasting<Type[]>): void {
  let enumNames: Pinned<Buf>;
  if (receiverTypes.length === 1) {
    const only = receiverTypes[0];
    enumNames = cx.state.descriptions.getOrInsertWithType(only, () => describeEnumTypes(receiverTypes)).clone();
  } else {
    enumNames = describeEnumTypes(receiverTypes);
  }
  if (cx.state.defersReports) {
    cx.state.deferredReports.push([node, message, enumNames]);
    return;
  }
  cx.report(node, message).data("enumNames", enumNames).drop();
}

/** Object and array literals are reported per property and element. */
function isArrayOrObjectLiteral(node: Expr): boolean {
  "use inline";
  const tag = node.tag();
  if (tag === ExprTag.Array || tag === ExprTag.Object) return true;
  return false;
}

/**
 * Without this, the literals inside a reported value would be reported again:
 * `const value: T = [Fruit.Apple, 1] as const;`
 */
function markChecked(cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>, node: Expr): void {
  const pending = pinned(vecOf([node]));
  while (pending.length > 0) {
    const node = pending.pop();
    const kind = node.kind();
    switch (kind.kind) {
      case ExprKindTag.Array: {
        const elements = kind.value;
        cx.state.checkedNodes.insert(node);
        for (const element of elements.each(Expr)) pending.push(element);
        continue;
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        cx.state.checkedNodes.insert(node);
        for (const property of properties.each(Prop)) {
          const expr = property.value();
          if (expr === null) continue;
          pending.push(expr);
        }
        continue;
      }
      case ExprKindTag.Cond:
        pending.pushAll(kind.yes, kind.no);
        continue;
      case ExprKindTag.Binary:
        if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
          pending.pushAll(kind.left, kind.right);
          continue;
        }
        break;
      case ExprKindTag.Spread: {
        const expr = kind.value;
        pending.push(expr);
        continue;
      }
      case ExprKindTag.As:
        pending.push(kind.expr);
        continue;
      case ExprKindTag.AsConst: {
        const expr = kind.value;
        pending.push(expr);
        continue;
      }
      case ExprKindTag.NonNull: {
        const expr = kind.value;
        pending.push(expr);
        continue;
      }
      case ExprKindTag.Satisfies:
        pending.push(kind.expr);
        continue;
    }
  }
}

/**
 * Bitwise combinations of an enum's members are its bit flags: `const readWrite: Flags = Flags.Read | Flags.Write;`,
 * `flags &= ~Flags.Write;`
 */
function isSafeEnumBitwiseExpression(node: Expr, receiverType: Type): boolean {
  if (!isSafeToRecurse(init())) return true;
  // Walk down the first operands in a loop, because `a | b | c | ..` is as deep as it is long.
  const operands = pinned(new Vec<[Expr, Expr | null]>(224));
  let at = node;
  for (;;) {
    const kind = at.kind();
    if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.BitAnd || kind.op === BinOp.BitXor || kind.op === BinOp.BitOr)) {
      const left = kind.left;
      operands.push([left, kind.right]);
      at = left;
    } else if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.BitNot) {
      const operand = kind.operand;
      operands.push([operand, null]);
      at = operand;
    } else {
      break;
    }
  }
  // The result for `first`, and then for the expression whose first operand it is.
  let isSafe: boolean = false;
  const all = operands.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const [first, other] = all[i];
    isSafe =
      (isSafe || !isMismatchedEnumAssignmentTypes(first.ty(), receiverType)) &&
      (other === null || isSafeEnumBitwiseExpression(other, receiverType) || !isMismatchedEnumAssignmentTypes(other.ty(), receiverType));
  }
  return isSafe;
}

function isUnsafeAssignment(
  cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>,
  senderNode: Expr,
  receiverType: Type,
  senderType: Type,
): boolean {
  "use inline";
  return cx.state.types.hasEnumAssignmentMismatch(senderType, receiverType) && !isSafeEnumBitwiseExpression(senderNode, receiverType);
}

/** Upstream's `checkAssignment`, for a `senderNode` that's known not to be an array or object literal. */
function checkAssignmentOfType(
  cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>,
  receiverType: Type,
  senderNode: Expr,
  senderType: Type,
  reportingNode: Span,
  message: Message,
): void {
  "use inline";
  if (isUnsafeAssignment(cx, senderNode, receiverType, senderType)) {
    report(cx, reportingNode, message, [receiverType]);
    markChecked(cx, senderNode);
  }
}

/** `receiverType` is only called if there might be something to report. */
function checkAssignment(
  cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>,
  receiverType: () => Type | null,
  senderNode: Expr,
  reportingNode: Span,
  message: Message,
): void {
  if (isArrayOrObjectLiteral(senderNode)) return;
  const receiverType2 = receiverType();
  if (receiverType2 !== null && !isWithoutEnums(receiverType2)) {
    checkAssignmentOfType(cx, receiverType2, senderNode, senderNode.ty(), reportingNode, message);
  }
}

/** `node` is a call, a `new`, or a tagged template, whose substitutions are the arguments. */
function checkArguments(cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>, node: Expr): void {
  const kind = node.kind();
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate)) return;
  const call = kind.value;
  if (call.args().every(Expr, arg => !!isArrayOrObjectLiteral(arg))) return;
  const signature = pinned(FunctionSignature.create(node));
  // The first parameter receives the template's strings, not a value.
  if (node.tag() === ExprTag.TaggedTemplate) signature.getNextParameterType();
  for (const argument of call.args().each(Expr)) {
    // takesFruits(...[Fruit.Apple, 1]);
    const kind = argument.kind();
    const spreadType = kind.kind === ExprKindTag.Spread ? kind.value.ty() : null;
    if (spreadType !== null && spreadType.isTupleType()) {
      const mismatchedParameterTypes = pinned(new Vec<Type>(64));
      const iterator = pinned(spreadType.getTypeArguments().intoIter());
      for (let elementType = iterator.next(); elementType !== null; elementType = iterator.next()) {
        const parameterType = signature.getNextParameterType();
        if (parameterType !== null && cx.state.types.hasEnumAssignmentMismatch(elementType, parameterType))
          mismatchedParameterTypes.push(parameterType);
      }
      if (mismatchedParameterTypes.length !== 0) report(cx, argument.span(), UNSAFE_ENUM_ARGUMENT, mismatchedParameterTypes.all());
      const tupleTarget = spreadType.tupleTarget();
      if (tupleTarget !== null && tupleTargetHasRestElement(tupleTarget)) signature.consumeRemainingArguments();
      continue;
    }
    // takesFruit(1);
    // takesFruits(...numbers);
    const parameterType = signature.getNextParameterType();
    checkAssignment(cx, () => parameterType, argument, argument.span(), UNSAFE_ENUM_ARGUMENT);
  }
}

/** Returns the member's types in what its class extends and implements. */
function getHeritageMemberTypes(member: Member): Vec<Type> {
  const found = pinned(new Vec<Type>(64));
  const parent = member.parent();
  if (parent.kind !== NodeKind.Class) return found.moved();
  const class_ = parent.value;
  if (class_.extends() === null && class_.implements().isEmpty(TypeNode)) return found.moved();
  const memberName = getStaticMemberAccessValue(member);
  const memberName2 = memberName !== null ? memberAccessValueAsString(memberName) : null;
  if (memberName2 === null) return found.moved();
  const classNode = member.tsNode().parent();
  if (classNode === null) return found.moved();
  const children = query(classNode.file, q => q.nodeChildren(classNode.raw));
  for (const item of children) {
    const heritageClause = TsNode.new(classNode.file, classNode.raw.file, item);
    if (heritageClause.kind() !== SemaNodeKind.HeritageClause) continue;
    const children2 = query(heritageClause.file, q => q.nodeChildren(heritageClause.raw));
    for (const item of children2) {
      const heritageType = TsNode.new(heritageClause.file, heritageClause.raw.file, item);
      const memberSymbol = heritageType.getTypeAtLocation().getProperty(memberName2);
      if (memberSymbol !== null) found.push(memberSymbol.getType());
    }
  }
  return found.moved();
}

function checkClassMember(cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>, member: Member): void {
  const value = member.init();
  if (value === null) return;
  if (member.kind() !== MemberKind.Property || member.isSignature() || (member.flags() & FLAGS_ABSTRACT) !== 0) return;
  // A class member isn't contextually typed by the member it implements or overrides:
  // `class Basket implements HasFruit { fruit = 1; }`
  const heritageMemberTypes = pinned(getHeritageMemberTypes(member));
  if (heritageMemberTypes.length !== 0) {
    const valueType = value.ty();
    if (heritageMemberTypes.all().every(x => isUnsafeAssignment(cx, value, x, valueType))) {
      report(cx, member.span(), UNSAFE_ENUM_ASSIGNMENT, heritageMemberTypes.all());
      markChecked(cx, value);
      return;
    }
  }
  checkAssignment(cx, () => member.typeAtLocation(), value, member.span(), UNSAFE_ENUM_ASSIGNMENT);
}

function checkMutation(cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>, targetNode: Expr, reportingNode: Expr): void {
  "use inline";
  const targetType = targetNode.ty();
  if (pinned(getEnumTypes(getConstraintType(targetType))).length !== 0) {
    report(cx, reportingNode.span(), UNSAFE_ENUM_MUTATION, [targetType]);
  }
}

function checkReturn(cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>, returnNode: Expr, reportingNode: Span): void {
  if (isArrayOrObjectLiteral(returnNode)) return;
  const functionNode = getParentFunctionNode(returnNode);
  if (functionNode === null) return;
  const signature = functionNode.signature();
  if (signature === null) return;
  const ty = signature.getReturnType();
  const receiverType = functionNode.isAsync() ? ty.getAwaitedType() : ty;
  if (receiverType !== null && !isWithoutEnums(receiverType)) {
    const ty = returnNode.ty();
    const senderType = functionNode.isAsync() ? ty.getAwaitedType() : ty;
    if (senderType !== null) {
      checkAssignmentOfType(cx, receiverType, returnNode, senderType, reportingNode, UNSAFE_ENUM_RETURN);
      // async function getFruit(): Promise<Fruit> { return Promise.resolve(1); }
      return;
    }
  }
}

/**
 * For `{ [key in Fruit]: string }` it's `Fruit`. For `{ [Fruit.Apple]: string; [Vegetable.Asparagus]: string }` it's
 * `Fruit.Apple` and `Vegetable.Asparagus`.
 */
function getMappedKeyConstraintTypes(declaration: TsNode, found: Pinned<Vec<Type>>): void {
  switch (declaration.kind()) {
    case SemaNodeKind.GetAccessor:
    case SemaNodeKind.Parameter:
    case SemaNodeKind.PropertyDeclaration:
    case SemaNodeKind.PropertySignature:
    case SemaNodeKind.VariableDeclaration:
      break;
    default:
      return;
  }
  const typeNode = declaration.typeNode();
  if (typeNode === null) return;
  const kind = typeNode.kind();
  if (kind === SemaNodeKind.MappedType) {
    const children = query(typeNode.file, q => q.nodeChildren(typeNode.raw));
    let tsNode: TsNode | null = null;
    for (const item of children) {
      const item2 = TsNode.new(typeNode.file, typeNode.raw.file, item);
      if (item2.kind() === SemaNodeKind.TypeParameter) {
        tsNode = item2;
        break;
      }
    }
    const tsNode2 = tsNode !== null ? tsNode.constraint() : null;
    const type2 = tsNode2 !== null ? tsNode2.getTypeFromTypeNode() : null;
    if (type2 !== null) found.push(type2);
    return;
  }
  if (kind === SemaNodeKind.TypeLiteral) {
    const children = query(typeNode.file, q => q.nodeChildren(typeNode.raw));
    for (const item of children) {
      const name = TsNode.new(typeNode.file, typeNode.raw.file, item).getName();
      if (name === null) continue;
      if (name.kind() !== SemaNodeKind.ComputedPropertyName) continue;
      const expression = name.expression();
      if (expression === null) continue;
      found.push(expression.getTypeAtLocation());
    }
  }
}

/** `declare const foo: { [key in Fruit]: string }; foo[0];` */
function checkComputedMember(cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>, node: Expr): void {
  const kind = node.kind();
  if (kind.kind !== ExprKindTag.Index) return;
  const index = kind.index;
  const expression = node.tsNode().expression();
  const symbol = expression !== null ? expression.getSymbolAtLocation() : null;
  if (symbol === null) return;
  const receiverTypes = pinned(new Vec<Type>(64));
  const file = symbol.file;
  const declarations = query(file, q => q.declarations(symbol.id));
  for (const declaration of declarations) {
    const declaration2 = TsNode.of(file, declaration);
    getMappedKeyConstraintTypes(declaration2, receiverTypes);
  }
  if (receiverTypes.length === 0) return;
  const senderType = index.ty();
  const isUnsafe = receiverTypes.all().every(x => cx.state.types.hasEnumAssignmentMismatch(senderType, x) || !senderType.isAssignableTo(x));
  if (isUnsafe) report(cx, index.span(), UNSAFE_ENUM_ACCESS, receiverTypes.all());
}

/**
 * Checks `senderNode`, which is in `literal`, against `receiverNode`'s contextual type. Unless `isFinal`, an unsafe
 * part isn't reported. Instead the literal is queued, and the function returns true to stop checking its other parts.
 */
function checkPartOfLiteral(
  cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>,
  literal: Expr,
  given: [Expr, Expr],
  reportingNode: Span,
  isFinal: boolean,
): boolean {
  const [receiverNode, senderNode] = given;
  if (senderNode.isMissing() || isArrayOrObjectLiteral(senderNode)) return false;
  const receiverType = receiverNode.contextualType();
  if (!(receiverType !== null && !isWithoutEnums(receiverType))) return false;
  if (!isUnsafeAssignment(cx, senderNode, receiverType, senderNode.ty())) return false;
  if (!isFinal) {
    cx.state.pending.push(literal);
    return true;
  }
  report(cx, reportingNode, UNSAFE_ENUM_ASSIGNMENT, [receiverType]);
  markChecked(cx, senderNode);
  return false;
}

/** `const fruits: Fruit[] = [1, ...numbers];`, `const box: { fruit: Fruit } = { fruit: 1, ...source };` */
function checkLiteral(cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>, node: Expr, isFinal: boolean): void {
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Array) {
    const elements = kind.value;
    for (const element of elements.each(Expr)) if (checkPartOfLiteral(cx, node, [element, element], element.span(), isFinal)) return;
    return;
  }
  if (kind.kind === ExprKindTag.Object) {
    const properties = kind.value;
    for (const property of properties.each(Prop)) {
      const value = property.value();
      if (value === null) continue;
      const kind = property.kind();
      let receiverNode: Expr;
      switch (kind) {
        case PropKind.Spread:
          receiverNode = node;
          break;
        case PropKind.Init:
        case PropKind.Shorthand:
          receiverNode = value;
          break;
        default:
          // For TypeScript a method's function isn't an expression, so it has no contextual type.
          continue;
      }
      if (checkPartOfLiteral(cx, node, [receiverNode, value], property.span(), isFinal)) return;
    }
  }
}

function checkAssignmentExpression(cx: Pinned<Cx<NoUnsafeEnumAssignment, Pinned<State>>>, node: Expr): void {
  const kind = node.kind();
  if (kind.kind !== ExprKindTag.Assign) return;
  const op = kind.op !== 255 ? (kind.op as BinOp) : null;
  const { target, value } = kind;
  if (
    op === null ||
    (op !== null &&
      (op === BinOp.And || op === BinOp.BitAnd || op === BinOp.Nullish || op === BinOp.BitXor || op === BinOp.BitOr || op === BinOp.Or))
  ) {
    checkAssignment(cx, () => target.ty(), value, node.span(), UNSAFE_ENUM_ASSIGNMENT);
    return;
  }
  checkMutation(cx, target, node);
}

/** The listeners for a file without JSX. */
const WITHOUT_JSX: Pinned<On> = On.new()
  .getMembers()
  .withExprs([ExprTag.Fn])
  .withStmts([StmtTag.Return])
  .withExprs([ExprTag.Assign, ExprTag.Unary])
  .params()
  .withPats([PatTag.Object, PatTag.Array])
  .varDecls()
  .withExprs([ExprTag.Call, ExprTag.New, ExprTag.TaggedTemplate])
  .withExprs([ExprTag.Index, ExprTag.As])
  .withExprs([ExprTag.Array, ExprTag.Object])
  .finish();

const NO_UNSAFE_ENUM_ASSIGNMENT_ON: Pinned<On> = WITHOUT_JSX.props();
