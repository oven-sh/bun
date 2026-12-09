"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { u64 } from "dough";
import type { Key } from "../ast/decl.ts";
import type { Expr } from "../ast/expr.ts";
import { nodeSpan } from "../ast/node.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { nameOfKey } from "./util-ast.ts";
import { isMemberCalled } from "./util-is-create-element.ts";
import { ULTIMATE_LATEST_SEMVER, getReactVersionFromContext } from "./util-version.ts";
import type { File } from "../runner.ts";
import type { Span } from "../span.ts";
import { AncestorMemo } from "../utils/ancestor-memo.ts";
import { estreeParent, estreeTypeName } from "../utils/estree-compat.ts";
import { ExprTag } from "../../sema/hir.ts";

/** `context.options[0]` */
export const enum Mode {
  AllowInFunc,
  DisallowInFunc,
}

/** `methodNoopsAsOf`. Each version means `>=`. */
const METHOD_NOOPS_AS_OF: [[string, [u64, u64, u64]], [string, [u64, u64, u64]]] = [
  ["componentDidMount", [16n, 3n, 0n]],
  ["componentDidUpdate", [16n, 3n, 0n]],
];

export function shouldBeNoop(file: File, methodName: string): boolean {
  let asOf: [string, [u64, u64, u64]] | null = null;
  for (const item of [METHOD_NOOPS_AS_OF[0], METHOD_NOOPS_AS_OF[1]] as const) {
    if (item[0] === methodName) {
      asOf = item;
      break;
    }
  }
  if (asOf === null) return false;
  const version = getReactVersionFromContext(file);
  const pair = asOf[1];
  const x = version[0];
  const pairX = pair[0];
  const versionX = version[1];
  const x2 = pair[1];
  const x3 = version[2];
  const x4 = pair[2];
  return (
    (orderOf(x, pairX) || orderOf(versionX, x2) || orderOf(x3, x4)) >= 0 &&
    !(version[0] === ULTIMATE_LATEST_SEMVER[0] && version[1] === ULTIMATE_LATEST_SEMVER[1] && version[2] === ULTIMATE_LATEST_SEMVER[2])
  );
}

/** Caches the ancestor walks from a file's calls, for one `nameMatches`. */
export class Walks implements Value {
  constructor(
    /** Nearest ancestor with a matching name: its range and its `key.name`. */
    readonly methods: Inline<Pinned<AncestorMemo<[Span, Bytes]>>>,
    /** Nearest ancestor that's a function. */
    readonly functions: Inline<Pinned<AncestorMemo<Node>>>,
  ) {}

  moved(): Walks {
    return new Walks(this.methods.moved(), this.functions.moved());
  }

  static default(): Walks {
    "use inline";
    return new Walks(AncestorMemo.default(), AncestorMemo.default());
  }
}

/** `/Function(Expression|Declaration)$/.test(ancestor.type)` */
function isFunction(ancestor: Node): boolean {
  "use inline";
  if (ancestor.kind !== NodeKind.Func) return false;
  const typeName = estreeTypeName(ancestor);
  return typeName.endsWith("FunctionExpression") || typeName.endsWith("FunctionDeclaration");
}

/** `ancestor.key.name` of a `Property`, a `MethodDefinition` or a `PropertyDefinition`. */
function nameOfMethod(ancestor: Node): Bytes | null {
  let key: Key | null;
  switch (ancestor.kind) {
    case NodeKind.Prop:
      key = ancestor.value.key();
      break;
    case NodeKind.PatProp:
      key = ancestor.value.key();
      break;
    case NodeKind.Member:
      key = ancestor.value.key();
      break;
    default:
      key = null;
  }
  if (key === null) return null;
  const typeName = estreeTypeName(ancestor);
  if (typeName === "Property" || typeName === "MethodDefinition" || typeName === "PropertyDefinition") return nameOfKey(key);
  return null;
}

/** The `CallExpression` listener. On `Some`, report `call.callee()` with this `data.name`. */
export function methodEnclosingSetState(call: Expr, nameMatches: (a: Bytes) => boolean, mode: Mode, walks: Pinned<Walks>): Bytes | null {
  const call2 = call.asCall();
  if (call2 === null) return null;
  const callee = call2.callee();
  if (!isMemberCalled(callee, "setState")) return null;
  const calleeObject = callee.object();
  if (!(calleeObject !== null && calleeObject.tag() === ExprTag.This)) return null;
  // `depth` only grows on the way up, so if the nearest ancestor with a matching name isn't
  // reported, none is.
  const call3: Node = { kind: NodeKind.Expr, value: call };
  const walksSpan = walks.methods.findWith(call3, estreeParent, (given, ancestor) => {
    const name = nameOfMethod(ancestor);
    if (!(name !== null && nameMatches(name))) return null;
    return [nodeSpan(ancestor), name];
  });
  if (walksSpan === null) return null;
  const [method, name] = walksSpan;
  // `depth > 1`: the call is inside two functions that are inside the method.
  if (mode === Mode.DisallowInFunc) return name;
  const node = walks.functions.findWith(call3, estreeParent, (given, ancestor) => (isFunction(ancestor) ? ancestor : null));
  const second =
    node !== null ? walks.functions.findWith(node, estreeParent, (given, ancestor) => (isFunction(ancestor) ? ancestor : null)) : null;
  const isDeep = second !== null && method.contains(nodeSpan(second));
  return !isDeep ? name : null;
}
