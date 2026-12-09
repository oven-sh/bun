"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isSame, isText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { letters } from "dough";
import { type Func, KeyKindTag, Member } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { Stmt } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import { fileScope } from "../../semantic/index.ts";
import { getStaticValue } from "../eslint-utils/get-static-value.ts";
import { StaticSymbolKind, StaticValueKind, staticValueToJsString } from "../eslint-utils/static-value.ts";
import { siblingStatements } from "./estree.ts";
import { type FromFrom, type NodeWithKey, nodeWithKeyFrom, nodeWithKeyIsConstructor, nodeWithKeyKey } from "./misc.ts";
import { isFunctionType_DeclFunc } from "./predicates.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import type { FxHasher } from "../../../model/rustc-hash.ts";
import { FLAGS_ABSTRACT, FLAGS_DEFAULT, FLAGS_EXPORT, type Flags } from "../../../sema/hir.ts";

const PROMISE_CONSTRUCTOR_ARRAY_METHODS: [string, string, string, string] = ["all", "allSettled", "race", "any"];

const IS_PROMISE_AGGREGATOR_METHOD_TABLE: Lasting<string[]> = [
  PROMISE_CONSTRUCTOR_ARRAY_METHODS[0],
  PROMISE_CONSTRUCTOR_ARRAY_METHODS[1],
  PROMISE_CONSTRUCTOR_ARRAY_METHODS[2],
  PROMISE_CONSTRUCTOR_ARRAY_METHODS[3],
];

export function equalsMemberAccessValue(memberAccessValue: MemberAccessValue, memberAccessValue2: MemberAccessValue): boolean {
  switch (memberAccessValue.kind) {
    case MemberAccessValueKind.String:
      return (
        memberAccessValue2.kind === MemberAccessValueKind.String &&
        isSame(cowDeref_U8s(memberAccessValue.value), cowDeref_U8s(memberAccessValue2.value))
      );
    case MemberAccessValueKind.WellKnownSymbol:
      return memberAccessValue2.kind === MemberAccessValueKind.WellKnownSymbol && isSame(memberAccessValue.value, memberAccessValue2.value);
    case MemberAccessValueKind.RegisteredSymbol:
      return (
        memberAccessValue2.kind === MemberAccessValueKind.RegisteredSymbol &&
        isSame(cowDeref_U8s(memberAccessValue.value), cowDeref_U8s(memberAccessValue2.value))
      );
  }
}

export function memberAccessValueEq(self: MemberAccessValue, other: MemberAccessValue): boolean {
  return equalsMemberAccessValue(self, other);
}

export function memberAccessValueHash_13(self: MemberAccessValue, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case MemberAccessValueKind.String: {
      const self0 = self.value;
      const all = cowDeref_U8s(self0);
      state.writeUsize(all.length);
      state.write(all);
      return;
    }
    case MemberAccessValueKind.WellKnownSymbol: {
      const self0 = self.value;
      state.writeUsize(self0.length);
      state.write(self0);
      return;
    }
    case MemberAccessValueKind.RegisteredSymbol: {
      const self0 = self.value;
      const all = cowDeref_U8s(self0);
      state.writeUsize(all.length);
      state.write(all);
      return;
    }
  }
}

/** The result of [`getStaticMemberAccessValue`]: upstream's `string | symbol`. */
export const enum MemberAccessValueKind {
  String,
  /** `Symbol.iterator` is `WellKnownSymbol(b"iterator")`. */
  WellKnownSymbol,
  /** `Symbol.for("a")` is `RegisteredSymbol(b"a")`. */
  RegisteredSymbol,
}
export type MemberAccessValue =
  | { readonly kind: MemberAccessValueKind.String; readonly value: Cow<Bytes, Pinned<Buf>> }
  | { readonly kind: MemberAccessValueKind.WellKnownSymbol; readonly value: Bytes }
  | { readonly kind: MemberAccessValueKind.RegisteredSymbol; readonly value: Cow<Bytes, Pinned<Buf>> };

/** The value if `typeof value === 'string'`. */
export function memberAccessValueAsString(self: MemberAccessValue): Bytes | null {
  "use inline";
  if (self.kind === MemberAccessValueKind.String) return cowDeref_U8s(self.value);
  return null;
}

/** `getStaticValue(e, scope)`, with `String()` applied to anything that isn't a symbol. */
function staticKeyValue(e: Expr): MemberAccessValue | null {
  const value = getStaticValue(e, fileScope(e.file));
  if (value === null) return null;
  if (value.kind === StaticValueKind.Symbol && value.value.kind === StaticSymbolKind.WellKnown) {
    const name = value.value.value;
    return { kind: MemberAccessValueKind.WellKnownSymbol, value: bytesNear(name) };
  }
  if (value.kind === StaticValueKind.Symbol && value.value.kind === StaticSymbolKind.Registered) {
    const key = value.value.value;
    return { kind: MemberAccessValueKind.RegisteredSymbol, value: key };
  }
  const jsString = staticValueToJsString(value);
  if (jsString === null) return null;
  return { kind: MemberAccessValueKind.String, value: jsString };
}

/**
 * typescript-eslint's `getStaticMemberAccessValue`: the key that a member access (an `Expr`) reads, or that a `Member`
 * or a `Prop` declares, if it's known without running the program. A number becomes a string: `a[0]` is `"0"`. As
 * upstream, `a.#b` is `"b"`, without the `#`.
 */
export function getStaticMemberAccessValue<U extends FromFrom>(node: U): MemberAccessValue | null {
  return staticMemberAccessValueOf(nodeWithKeyFrom(node));
}

function staticMemberAccessValueOf(node: NodeWithKey): MemberAccessValue | null {
  const keyKind = nodeWithKeyKey(node);
  if (keyKind === null && nodeWithKeyIsConstructor(node)) {
    return { kind: MemberAccessValueKind.String, value: { kind: CowKind.Borrowed, value: letters("constructor") } };
  }
  if (keyKind === null) return null;
  if (keyKind !== null && keyKind.kind === KeyKindTag.Private) {
    const name = keyKind.value;
    return { kind: MemberAccessValueKind.String, value: { kind: CowKind.Borrowed, value: stripPrefix(name.bytes(), "#") ?? NOTHING } };
  }
  if (
    keyKind !== null &&
    (keyKind.kind === KeyKindTag.Ident ||
      keyKind.kind === KeyKindTag.String ||
      keyKind.kind === KeyKindTag.Number ||
      keyKind.kind === KeyKindTag.ComputedString ||
      keyKind.kind === KeyKindTag.ComputedNumber)
  ) {
    const name = keyKind.value;
    return { kind: MemberAccessValueKind.String, value: { kind: CowKind.Borrowed, value: name.bytes() } };
  }
  if (!(keyKind !== null && keyKind.kind === KeyKindTag.Computed)) unreachable();
  return staticKeyValue(keyKind.value);
}

/**
 * typescript-eslint's `isStaticMemberAccessOfValue`, for string values: true if the node looks like `x.value`,
 * `x['value']`, or `const v = 'value'; x[v]`, for one of `values`.
 *
 * To compare with a value returned by `getStaticMemberAccessValue`, which can be a symbol, compare two of its
 * results.
 */
export function isStaticMemberAccessOfValue<U extends FromFrom>(node: U, values: Lasting<Bytes[]>): boolean {
  const memberAccessValue = getStaticMemberAccessValue(node);
  const value = memberAccessValue !== null ? memberAccessValueAsString(memberAccessValue) : null;
  return value !== null && values.some(x => isSame(x, value));
}

/**
 * typescript-eslint's `isStaticMemberAccessOfValue`, for string values: true if the node looks like `x.value`,
 * `x['value']`, or `const v = 'value'; x[v]`, for one of `values`.
 *
 * To compare with a value returned by `getStaticMemberAccessValue`, which can be a symbol, compare two of its
 * results.
 */
export function isStaticMemberAccessOfValue_ExprExprStr(node: Expr, values: Lasting<string[]>): boolean {
  const memberAccessValue = getStaticMemberAccessValue(node);
  const value = memberAccessValue !== null ? memberAccessValueAsString(memberAccessValue) : null;
  return value !== null && values.some(x => isText(value, x));
}

/** The object of the member access that the `Call` `call` calls, if the member is one of `names`. */
function objectOfCalledMethod(call: Expr, names: Lasting<string[]>): Expr | null {
  const call2 = call.asCall();
  if (call2 === null) return null;
  const callee = call2.callee();
  // `(a?.b)()` calls a `ChainExpression`.
  if (callee.isChainRoot()) return null;
  const obj = callee.object();
  if (obj === null) return null;
  return isStaticMemberAccessOfValue_ExprExprStr(callee, names) ? obj : null;
}

/**
 * typescript-eslint's `isArrayMethodCallWithPredicate`: true if `call` calls an array's `every`, `filter`, `find`,
 * `findIndex`, `findLast`, `findLastIndex` or `some`.
 *
 * `isArrayOrTuple` receives the object and does upstream's type test: whether a constituent of the constrained type
 * at that location is an array or a tuple type.
 */
export function isArrayMethodCallWithPredicate(call: Expr, isArrayOrTuple: (a: Expr) => boolean): boolean {
  "use inline";
  const expr = objectOfCalledMethod(call, ARRAY_PREDICATE_FUNCTIONS);
  return expr !== null && isArrayOrTuple(expr);
}

const ARRAY_PREDICATE_FUNCTIONS: Lasting<string[]> = ["every", "filter", "find", "findIndex", "findLast", "findLastIndex", "some"];

/**
 * typescript-eslint's `isPromiseAggregatorMethod`: true if `call` calls the `Promise` constructor's `all`,
 * `allSettled`, `race` or `any`.
 *
 * `isPromiseConstructorLike` receives the object and does upstream's type test: `isPromiseConstructorLike` of the
 * constrained type at that location.
 */
export function isPromiseAggregatorMethod(call: Expr, isPromiseConstructorLike: (a: Expr) => boolean): boolean {
  "use inline";
  const expr = objectOfCalledMethod(call, IS_PROMISE_AGGREGATOR_METHOD_TABLE);
  return expr !== null && isPromiseConstructorLike(expr);
}

/** A `TSDeclareFunction`, with its statement's flags. */
function asDeclareFunction(statement: Stmt): [Func, Flags] | null {
  const func = statement.asFn();
  if (func !== null && !func.hasBody()) return [func, statement.flags()];
  return null;
}

function functionHasOverloadSignatures(statement: Stmt, func: Func): boolean {
  const siblings = siblingStatements(statement);
  if (siblings === null) return false;
  const export_ = (statement.flags() & EXPORT_DEFAULT) >>> 0;
  const funcName = func.getName();
  const name = funcName !== null ? funcName.name : null;
  let found: boolean = false;
  for (const sibling of siblings.each(Stmt)) {
    const declareFunction = asDeclareFunction(sibling);
    if (declareFunction === null) continue;
    const [other, flags] = declareFunction;
    if ((flags & EXPORT_DEFAULT) >>> 0 === export_) {
      let holds = export_ === EXPORT_DEFAULT;
      if (!holds) {
        const otherName = other.getName();
        const name2 = otherName !== null ? otherName.name : null;
        holds = name2 === null || name === null ? name2 === null && name === null : name2.eq2(name);
      }
      if (holds) {
        found = true;
        break;
      }
    }
  }
  return found;
}

const EXPORT_DEFAULT: Flags = FLAGS_EXPORT | FLAGS_DEFAULT;

function methodHasOverloadSignatures(member: Member): boolean {
  const parent = member.parent();
  if (parent.kind !== NodeKind.Class) return false;
  const class_ = parent.value;
  const key = getStaticMemberAccessValue(member);
  let found: boolean = false;
  for (const other of class_.members().each(Member)) {
    if ((other.flags() & FLAGS_ABSTRACT) === 0) {
      const node = other.func();
      if (node !== null && isFunctionType_DeclFunc(node)) {
        const staticMemberAccessValue = getStaticMemberAccessValue(other);
        if (
          staticMemberAccessValue === null || key === null
            ? staticMemberAccessValue === null && key === null
            : equalsMemberAccessValue(staticMemberAccessValue, key)
        ) {
          found = true;
          break;
        }
      }
    }
  }
  return found;
}

/**
 * typescript-eslint's `hasOverloadSignatures`, for a function declaration (its `Func` or its `Stmt`) or a class method
 * (its `Member`): true if it has a sibling declaration without a body and with the same name. For an exported
 * function, the sibling must be exported the same way.
 */
export function hasOverloadSignatures(node: Node): boolean {
  switch (node.kind) {
    case NodeKind.Member: {
      const member = node.value;
      return methodHasOverloadSignatures(member);
    }
    case NodeKind.Func: {
      const func = node.value;
      const owner = func.owner();
      if (owner.kind === NodeKind.Stmt) {
        const statement = owner.value;
        return functionHasOverloadSignatures(statement, func);
      }
      if (owner.kind === NodeKind.Member) {
        const member = owner.value;
        return methodHasOverloadSignatures(member);
      }
      return false;
    }
    case NodeKind.Stmt: {
      const statement = node.value;
      const func = statement.asFn();
      if (func !== null) return functionHasOverloadSignatures(statement, func);
      return false;
    }
    default:
      return false;
  }
}
