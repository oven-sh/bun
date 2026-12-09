"use on demand";
"use among threads";
import { concat } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { both, either } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { FnBodyKind, Func, type Member, type Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeSpan } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove, fixerReplace2 } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { type TokensToken, tokensIn } from "../../tokens/index.ts";
import type { Signature } from "../../types/signature.ts";
import { getCallSignaturesOfType, isTypeParameter, unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { getBaseTypesOfClassMember } from "../../types/utils/get-base-types-of-class-member.ts";
import { HasSideEffectOptions, hasSideEffect } from "../../utils/eslint-utils/has-side-effect.ts";
import { getFunctionHeadLoc } from "../../utils/ts-utils/head-loc.ts";
import { WrappingFixerParams, getWrappingFixer } from "../../utils/ts-utils/wrapping-fixer.ts";
import {
  TYPE_FLAGS_ANY,
  TYPE_FLAGS_NEVER,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_UNDEFINED,
  TYPE_FLAGS_VOID,
  TYPE_FLAGS_VOID_LIKE,
  type TypeFlags,
} from "../../../sema/check/services/vocabulary.ts";
import { EMPTY_ID_LIST, ExprTag, FLAGS_ABSTRACT, FLAGS_ACCESSOR, Keyword, MemberKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow passing a value-returning function in a position accepting a void function. */
export class StrictVoidReturn implements Value {
  constructor(readonly allowedReturnType: TypeFlags) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("strict-void-return", Kind.Problem).getHasSuggestions().getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withExprs([ExprTag.Array, ExprTag.Assign, ExprTag.Call, ExprTag.New])
      .withStmts([StmtTag.Return])
      .getMembers()
      .props()
      .varDecls()
      .finish();
  }

  isAllowedReturnType(ty: Type): boolean {
    const flags = ty.flags();
    return (flags & this.allowedReturnType) !== 0 || ((flags & TYPE_FLAGS_ANY) !== 0 && ty.isUnresolved());
  }

  /**
   * True if `node` is a function that isn't already void. Nothing else is ever reported, and this is cheaper than
   * finding the expected type, so it's checked first.
   */
  returnsAValue(node: FuncNode): boolean {
    const actualType = node.kind === FuncNodeKind.Expr ? node.value.ty() : node.value.typeAtLocation();
    const apparentType = actualType.getApparentType();
    // tsgolint uses the type's own signatures, and a union with `undefined` has none: `a ? () => 1 : undefined`.
    if (apparentType.file.language.isOxlint) {
      const iterator = pinned(apparentType.getCallSignatures().iter());
      let found: boolean = false;
      for (let signature = iterator.next(); signature !== null; signature = iterator.next()) {
        const iterator2 = pinned(unionConstituents(signature.getReturnType()).iter());
        let holds: boolean = true;
        for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
          if (!this.isAllowedReturnType(next)) {
            holds = false;
            break;
          }
        }
        if (!holds) {
          found = true;
          break;
        }
      }
      return found;
    }
    const all = getCallSignaturesOfType(apparentType).all();
    let found: boolean = false;
    for (const item of all) {
      const iterator = pinned(unionConstituents(item.getReturnType()).iter());
      let holds: boolean = true;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (!this.isAllowedReturnType(next)) {
          holds = false;
          break;
        }
      }
      if (!holds) {
        found = true;
        break;
      }
    }
    return found;
  }

  isCandidate(node: Expr): boolean {
    "use inline";
    return mayBeFunction(node) && this.returnsAValue({ kind: FuncNodeKind.Expr, value: node });
  }

  /** `checkExpressionNode` */
  checkExpressionNode(node: Expr, cx: Pinned<Cx<StrictVoidReturn>>): void {
    if (this.isCandidate(node) && expectsVoidFunction(node)) this.reportNonVoidFunction({ kind: FuncNodeKind.Expr, value: node }, cx);
  }

  /** `checkFunctionCallNode` */
  checkFunctionCallNode(callNode: Expr, cx: Pinned<Cx<StrictVoidReturn>>): void {
    const kind = callNode.kind();
    let call: Call;
    let isNew: boolean;
    if (kind.kind === ExprKindTag.Call) {
      call = kind.value;
      isNew = false;
    } else if (kind.kind === ExprKindTag.New) {
      call = kind.value;
      isNew = true;
    } else {
      return;
    }
    let callee: Pinned<Vec<Signature>> | null = null;
    let count = 0;
    for (const argNode of call.args().each(Expr)) {
      const i = count++;
      if (!this.isCandidate(argNode)) continue;
      if (callee === null) {
        const iterator = pinned(unionConstituents(call.callee().tsNodeWithParentheses().getTypeAtLocation()).iter());
        const all = pinned(new Vec<Signature>(64));
        for (let ty = iterator.next(); ty !== null; ty = iterator.next()) {
          const iterator2 = pinned((isNew ? ty.getConstructSignatures() : ty.getCallSignatures()).intoIter());
          for (let next = iterator2.next(); next !== null; next = iterator2.next()) all.push(next);
        }
        callee = all;
      }
      // The types from all of the call signatures.
      const expected = ExpectedReturnTypes.of(callee.all(), i, call.callee());
      const hasSingleSignature = callee.length === 1;
      // The contextual type comes from the first overload, though another one may match the call.
      const isVoidExpected =
        ((hasSingleSignature || expected.areAllVoid) && expectsVoidFunction(argNode)) ||
        (expected.isAnyVoid && expected.areAllNullishOrAny);
      if (isVoidExpected) this.reportNonVoidFunction({ kind: FuncNodeKind.Expr, value: argNode }, cx);
    }
  }

  /** `JSXAttribute`, and `checkObjectPropertyNode` for the properties of an `ObjectExpression`. */
  checkProp(propNode: Prop, cx: Pinned<Cx<StrictVoidReturn>>): void {
    const valueNode = propNode.value();
    if (valueNode === null) return;
    if (propNode.isJsxAttribute()) {
      if (propNode.kind() === PropKind.Init && valueNode.jsxContainerSpan() !== null) this.checkExpressionNode(valueNode, cx);
      return;
    }
    const kind = propNode.kind();
    switch (kind) {
      case PropKind.Init:
        break;
      case PropKind.Shorthand:
        if (valueNode.tag() === ExprTag.Ident) break;
        return;
      case PropKind.Method: {
        // With a default value it's an `AssignmentPattern`.
        const func = propNode.func();
        const key = propNode.key();
        const parent = propNode.parent();
        if (!(func !== null && key !== null && parent.kind === NodeKind.Expr)) return;
        const object = parent.value;
        const name = key.getName();
        if (!(name !== null && !key.isComputed())) return;
        if (this.returnsAValue({ kind: FuncNodeKind.Method, value: func })) {
          const contextualType = object.tsNode().getContextualType();
          const propSymbol = contextualType !== null ? contextualType.getProperty(name.bytes()) : null;
          if (propSymbol !== null && isVoidReturningFunctionType(propSymbol.getTypeAtLocation(propNode))) {
            this.reportNonVoidFunction({ kind: FuncNodeKind.Method, value: func }, cx);
          }
        }
        return;
      }
      default:
        return;
    }
    if (this.isCandidate(valueNode)) {
      const parent = propNode.parent();
      if (parent.kind === NodeKind.Expr && !parent.value.isAssignmentTarget() && expectsVoidFunction(valueNode)) {
        this.reportNonVoidFunction({ kind: FuncNodeKind.Expr, value: valueNode }, cx);
      }
    }
  }

  /** `checkClassPropertyNode`, `checkClassMethodNode` */
  checkMember(member: Member, cx: Pinned<Cx<StrictVoidReturn>>): void {
    if (member.isSignature() || (member.flags() & FLAGS_ABSTRACT) !== 0) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const kind = member.kind();
    let funcNode: FuncNode;
    matched: {
      switch (kind) {
        case MemberKind.Property:
          if (isOxlint || (member.flags() & FLAGS_ACCESSOR) === 0) {
            // An auto-accessor is a `PropertyDeclaration` in tsgolint.
            const value = member.init();
            if (value !== null && mayBeFunction(value)) {
              funcNode = { kind: FuncNodeKind.Expr, value };
            } else {
              // tsgolint doesn't listen to accessors.
              return;
            }
            break matched;
          }
          return;
        case MemberKind.Getter:
        case MemberKind.Setter:
          if (isOxlint) return;
          break;
        case MemberKind.Method:
          break;
        default:
          return;
      }
      const func = member.func();
      if (func !== null && func.hasBody()) funcNode = { kind: FuncNodeKind.Method, value: func };
      else return;
    }
    if (!this.returnsAValue(funcNode)) return;
    const isVoidInABaseType = getBaseTypesOfClassMember(member)
      .all()
      .some(x => isVoidReturningFunctionType(x.baseMemberType));
    const isVoidExpected =
      isVoidInABaseType || holdsFor(funcNode, funcNode2 => funcNode2.kind === FuncNodeKind.Expr && expectsVoidFunction(funcNode2.value));
    if (isVoidExpected) this.reportNonVoidFunction(funcNode, cx);
  }

  /** `reportIfNonVoidFunction`, for a `funcNode` that [returns a value](Self::returns_a_value). */
  reportNonVoidFunction(funcNode: FuncNode, cx: Pinned<Cx<StrictVoidReturn>>): void {
    const self = this;
    let func: Func;
    if (funcNode.kind === FuncNodeKind.Method) {
      func = funcNode.value;
    } else {
      const e = funcNode.value;
      const kind = e.kind();
      if (cx.base.file.language.isOxlint && e.isParenthesized()) {
        // In tsgolint a parenthesized function is a `ParenthesizedExpression`, not a function, and it's
        // reported whole.
        cx.report(e.outerSpan(), NON_VOID_FUNC).drop();
        return;
      }
      if (kind.kind === ExprKindTag.Fn) {
        func = kind.value;
      } else {
        cx.report(e, NON_VOID_FUNC).drop();
        return;
      }
    }
    const func2 = func;
    // oxlint reports the whole function.
    const head = cx.base.file.language.isOxlint ? func2.span() : getFunctionHeadLoc(func2);
    if (func2.isGenerator()) {
      cx.report(head, NON_VOID_FUNC).drop();
      return;
    }
    if (func2.isAsync()) {
      const report = pinned(cx.report(head, ASYNC_FUNC));
      let reportLives = true;
      try {
        const body = func2.body();
        if (body.kind === FnBodyKind.Expr) {
          const body2 = body.value;
          reportLives = false;
          report.suggest(SUGGEST_ADD_VOID_OP, fixer => addVoidToArrowFix(fixer, func2, body2)).drop();
        } else {
          reportLives = false;
          report.suggest(SUGGEST_WRAP_IN_ASYNC_IIFE, (fixer: File): Pinned<Vec<Pinned<Fix>>> => wrapInAsyncIifeFix(fixer, func2)).drop();
        }
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
    const body = func2.body();
    if (body.kind === FnBodyKind.Expr) {
      const body2 = body.value;
      const gone = pinned(
        cx
          .report(cx.base.file.language.isOxlint ? body2.outerSpan() : body2.span(), NON_VOID_RETURN)
          .suggest(SUGGEST_ADD_VOID_OP, fixer => addVoidToArrowFix(fixer, func2, body2)),
      );
      gone.drop();
      return;
    }
    const returnType = func2.returnType();
    if (returnType !== null && !returnType.isKeyword(Keyword.Void)) {
      cx.report(returnType, NON_VOID_FUNC).drop();
      return;
    }
    const { file, id: at } = func2;
    const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
    const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
    for (const id of ids) {
      const statement = Stmt.new(file, id);
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Return && kind.value !== null) {
        const argument = kind.value;
        let holds: boolean;
        if (cx.base.file.language.isOxlint) {
          // tsgolint checks each constituent of a union.
          const iterator = pinned(unionConstituents(argument.ty()).iter());
          let found: boolean = true;
          for (let next = iterator.next(); next !== null; next = iterator.next()) {
            if (!self.isAllowedReturnType(next)) {
              found = false;
              break;
            }
          }
          holds = found;
        } else {
          holds = self.isAllowedReturnType(argument.ty());
        }
        if (!holds) {
          // oxlint reports the statement.
          const span = statement.span();
          const { start, end } = span;
          const end2 = cx.base.file.language.isOxlint ? end : (start + ("return".length >>> 0)) >>> 0;
          cx.report(Span.new(start, end2), NON_VOID_RETURN).drop();
        }
      }
    }
  }

  static new(options: Lasting<Json[]>): StrictVoidReturn {
    "use inline";
    let allowedReturnType: TypeFlags = TYPE_FLAGS_VOID | TYPE_FLAGS_NEVER | TYPE_FLAGS_UNDEFINED;
    if (objectBoolOr(optionsObject(options, 0), "allowReturnAny", false)) allowedReturnType = (allowedReturnType | TYPE_FLAGS_ANY) >>> 0;
    return new StrictVoidReturn(allowedReturnType);
  }

  onExpr(node: Expr, cx: Pinned<Cx<StrictVoidReturn>>): void {
    const kind = node.kind();
    if (kind.kind === ExprKindTag.Array) {
      const elements = kind.value;
      for (const element of elements.each(Expr)) {
        if (this.isCandidate(element) && !node.isAssignmentTarget() && expectsVoidFunction(element)) {
          this.reportNonVoidFunction({ kind: FuncNodeKind.Expr, value: element }, cx);
        }
      }
      return;
    }
    if (kind.kind === ExprKindTag.Assign) {
      const value = kind.value;
      // A default value is in an `AssignmentPattern`. In tsgolint every default except a shorthand property's
      // is a `BinaryExpression`.
      const isOxlint = cx.base.file.language.isOxlint;
      if (this.isCandidate(value)) {
        if (!(!isOxlint && node.isAssignmentTarget())) {
          const parent = node.parent();
          if (!(parent.kind === NodeKind.Prop && parent.value.kind() === PropKind.Shorthand) && expectsVoidFunction(value)) {
            this.reportNonVoidFunction({ kind: FuncNodeKind.Expr, value }, cx);
            return;
          }
        }
      }
      return;
    }
    this.checkFunctionCallNode(node, cx);
  }

  onStmt(node: Stmt, cx: Pinned<Cx<StrictVoidReturn>>): void {
    "use inline";
    const kind = node.kind();
    if (kind.kind === StmtKindTag.Return && kind.value !== null) {
      const argument = kind.value;
      this.checkExpressionNode(argument, cx);
    }
  }

  onMember(member: Member, cx: Pinned<Cx<StrictVoidReturn>>): void {
    this.checkMember(member, cx);
  }

  onProp(prop: Prop, cx: Pinned<Cx<StrictVoidReturn>>): void {
    this.checkProp(prop, cx);
  }

  onVarDecl(node: VarDecl, cx: Pinned<Cx<StrictVoidReturn>>): void {
    const init = node.init();
    if (init !== null) this.checkExpressionNode(init, cx);
  }

  finish(cx: Pinned<Cx<StrictVoidReturn>>): void {
    const end = cx.base.file.hir.fns.length;
    const bodies = pinned(new Vec<Expr>());
    for (let i = 0; i < end; i++) {
      const func = Func.fromRaw(cx.base.file, i >>> 0);
      if (!func.isInTree()) continue;
      const body = func.body();
      const expr = body.kind === FnBodyKind.Expr && func.isArrow() && mayBeFunction(body.value) ? body.value : null;
      if (expr === null) continue;
      bodies.push(expr);
    }
    sortSliceUnstableByKey(bodies.all(), body => body.spannedSpan().start, u32Cmp);
    for (const body of bodies.all()) this.checkExpressionNode(body, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const ASYNC_FUNC: Message = Message.new("asyncFunc", "Async function used in a context where a void function is expected.");

const NON_VOID_FUNC: Message = Message.new("nonVoidFunc", "Value-returning function used in a context where a void function is expected.");

const NON_VOID_RETURN: Message = Message.new("nonVoidReturn", "Value returned in a context where a void return is expected.");

const SUGGEST_ADD_VOID_OP: Message = Message.new("suggestAddVoidOp", "Add a void operator to discard the return value.");

const SUGGEST_WRAP_IN_ASYNC_IIFE: Message = Message.new("suggestWrapInAsyncIIFE", "Wrap the function body in an async IIFE.");

/** Summarizes the return types of the functions that a callee's signatures expect for one argument. */
class ExpectedReturnTypes implements Value {
  constructor(
    /** `void`, nullish, `any` or a type parameter, which isn't resolved even for an overload that matches the call. */
    readonly areAllVoid: boolean,
    readonly isAnyVoid: boolean,
    readonly areAllNullishOrAny: boolean,
  ) {}

  withAreAllVoid(value: boolean): ExpectedReturnTypes {
    "use inline";
    return new ExpectedReturnTypes(value, this.isAnyVoid, this.areAllNullishOrAny);
  }

  withIsAnyVoid(value: boolean): ExpectedReturnTypes {
    "use inline";
    return new ExpectedReturnTypes(this.areAllVoid, value, this.areAllNullishOrAny);
  }

  withAreAllNullishOrAny(value: boolean): ExpectedReturnTypes {
    "use inline";
    return new ExpectedReturnTypes(this.areAllVoid, this.isAnyVoid, value);
  }

  static of(funcSignatures: Lasting<Signature[]>, argIdx: usize, callee: Expr): ExpectedReturnTypes {
    let found: ExpectedReturnTypes = new ExpectedReturnTypes(true, false, true);
    for (const part of funcSignatures) {
      const parameters = part.parameters().get(argIdx);
      if (parameters === null) continue;
      const iterator = pinned(unionConstituents(parameters.getTypeAtLocation(callee)).intoIter());
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const nextIterator = pinned(next.getCallSignatures().intoIter());
        for (let next = nextIterator.next(); next !== null; next = nextIterator.next()) {
          const ty = next.getReturnType();
          const more = isVoid(ty) || isNullishOrAny(ty) || isTypeParameter(ty);
          found = found.withAreAllVoid(both(found.areAllVoid, more));
          const more2 = isVoid(ty);
          found = found.withIsAnyVoid(either(found.isAnyVoid, more2));
          const more3 = isNullishOrAny(ty);
          found = found.withAreAllNullishOrAny(both(found.areAllNullishOrAny, more3));
        }
      }
    }
    return found;
  }
}

/** The node in a position that expects a function. */
const enum FuncNodeKind {
  Expr,
  /** The `FunctionExpression` that's the `value` of a method or an accessor. */
  Method,
}
type FuncNode = { readonly kind: FuncNodeKind.Expr; readonly value: Expr } | { readonly kind: FuncNodeKind.Method; readonly value: Func };

/** True if `node`'s type can have call signatures at all. */
function mayBeFunction(node: Expr): boolean {
  if (node.hasJsdocCast()) return true;
  const tag = node.tag();
  let holds: boolean;
  switch (tag) {
    case ExprTag.Missing:
    case ExprTag.Spread:
    case ExprTag.Null:
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Number:
    case ExprTag.String:
    case ExprTag.BigInt:
    case ExprTag.Regex:
    case ExprTag.Template:
    case ExprTag.Array:
    case ExprTag.Object:
    case ExprTag.Class:
    case ExprTag.Unary:
      holds = true;
      break;
    default:
      holds = false;
  }
  return !holds;
}

function isVoid(ty: Type): boolean {
  return ty.hasFlags(TYPE_FLAGS_VOID);
}

function isNullishOrAny(ty: Type): boolean {
  "use inline";
  return ty.hasFlags(TYPE_FLAGS_VOID_LIKE | TYPE_FLAGS_UNDEFINED | TYPE_FLAGS_NULL | TYPE_FLAGS_ANY | TYPE_FLAGS_NEVER);
}

function isVoidReturningFunctionType(ty: Type): boolean {
  // tsgolint gets the signatures of each union constituent. An intersection has the signatures of all its
  // constituents.
  if (ty.file.language.isOxlint) {
    const iterator = pinned(unionConstituents(ty).iter());
    const all = pinned(new Vec<Signature>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const nextIterator = pinned(next.getCallSignatures().intoIter());
      for (let next = nextIterator.next(); next !== null; next = nextIterator.next()) all.push(next);
    }
    let signatures = all.all();
    if (signatures.length === 0) return false;
    let found: boolean = true;
    for (;;) {
      const left = signatures;
      if (left.length === 0) break;
      signatures = subarray(left, 1);
      const signature = left[0];
      const iterator = pinned(unionConstituents(signature.getReturnType()).iter());
      let holds: boolean = true;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (!isVoid(next)) {
          holds = false;
          break;
        }
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }
  const signatures = pinned(getCallSignaturesOfType(ty));
  if (signatures.length === 0) return false;
  const all = signatures.all();
  let found: boolean = true;
  for (const item of all) {
    const iterator = pinned(unionConstituents(item.getReturnType()).iter());
    let holds: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!isVoid(next)) {
        holds = false;
        break;
      }
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

/** True if `node`'s contextual type is a void function. */
function expectsVoidFunction(node: Expr): boolean {
  "use inline";
  const ty = node.contextualType();
  return ty !== null && isVoidReturningFunctionType(ty);
}

/** The `Property` or `MethodDefinition` that contains the function, otherwise the function. */
function funcHeadSpan(func: Func): Span {
  const owner = func.owner();
  if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    const parent = e.parent();
    if (parent.kind === NodeKind.Prop) {
      const prop = parent.value;
      if (!prop.isJsxAttribute() && prop.kind() !== PropKind.Spread) return prop.span();
    }
    return e.span();
  }
  return nodeSpan(owner);
}

/** Removes the `async` keyword and replaces the return type with `void`. */
function makeSyncFuncFix(fixer: File, func: Func): Vec<Pinned<Fix>> {
  const fixes = pinned(new Vec<Pinned<Fix>>());
  if (func.isAsync()) {
    const iterator = pinned(tokensIn(fixer, funcHeadSpan(func)));
    let asyncToken: TokensToken | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isText(next.value(), "async")) {
        asyncToken = next;
        break;
      }
    }
    if (asyncToken !== null) fixes.push(pinned(fixerRemove(fixer, asyncToken)));
  }
  const returnType = func.returnType();
  if (returnType !== null) fixes.push(pinned(fixerReplace2(fixer, returnType, "void")));
  return fixes.moved();
}

/**
 * Makes the function sync and adds a `void` operator to the arrow function's body. `null` if the body has no side
 * effects.
 */
function addVoidToArrowFix(fixer: File, func: Func, body: Expr): Pinned<Vec<Pinned<Fix>>> | null {
  if (!hasSideEffect(body, HasSideEffectOptions.default())) return null;
  const fixes = pinned(makeSyncFuncFix(fixer, func));
  fixes.push(getWrappingFixer(fixer, new WrappingFixerParams(body, [], code => concat(letters("void "), code[0]))));
  return fixes;
}

/**
 * Makes the function sync and wraps the body in an inner async IIFE. The IIFE is an arrow function so that `this`
 * doesn't change.
 */
function wrapInAsyncIifeFix(fixer: File, func: Func): Vec<Pinned<Fix>> {
  const fixes = pinned(makeSyncFuncFix(fixer, func));
  const arrow = func.arrowSpan();
  if (arrow !== null) {
    fixes.push(pinned(fixerInsertAfter(fixer, arrow, " void (async () =>")));
    fixes.push(pinned(fixerInsertAfter(fixer, func.estreeSpan(), ")()")));
  } else {
    const body = func.bodySpan();
    if (body !== null) {
      fixes.push(pinned(fixerInsertBefore(fixer, body, "{ (async () => ")));
      fixes.push(pinned(fixerInsertAfter(fixer, body, ")(); }")));
    }
  }
  return fixes.moved();
}
