"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ExprKindTag } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** A method's name, its full name, and its replacement. */
const METHODS: Lasting<[string, string, string][]> = [
  ["apply", "Function.prototype.apply", "Reflect.apply"],
  ["call", "Function.prototype.call", "Reflect.apply"],
  ["defineProperty", "Object.defineProperty", "Reflect.defineProperty"],
  ["getOwnPropertyDescriptor", "Object.getOwnPropertyDescriptor", "Reflect.getOwnPropertyDescriptor"],
  ["getPrototypeOf", "Object.getPrototypeOf", "Reflect.getPrototypeOf"],
  ["setPrototypeOf", "Object.setPrototypeOf", "Reflect.setPrototypeOf"],
  ["isExtensible", "Object.isExtensible", "Reflect.isExtensible"],
  ["getOwnPropertyNames", "Object.getOwnPropertyNames", "Reflect.getOwnPropertyNames"],
  ["preventExtensions", "Object.preventExtensions", "Reflect.preventExtensions"],
];

const PREFER_REFLECT_METHODS_AT_HAND: Inline<Lasting<[string, string, string][]>, 9> = METHODS.slice();

/** Require `Reflect` methods where applicable. */
export class PreferReflect implements Value {
  constructor(
    /** Bit `i` is set if `METHODS[i]` is in `exceptions`. */
    readonly exceptions: u16,
    readonly allowsDelete: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("prefer-reflect", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call, ExprTag.Unary]);
  }

  checkCall(e: Expr, cx: Pinned<Cx<PreferReflect>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    // `callee.property.name`: of an `Identifier`, computed or not, or a `PrivateIdentifier`.
    let object: Expr;
    const callKind = call.callee().kind();
    let method: Bytes;
    if (callKind.kind === ExprKindTag.Dot) {
      const obj = callKind.obj;
      const name = callKind.name.bytes();
      object = obj;
      method = stripPrefix(name, "#") ?? name;
    } else if (callKind.kind === ExprKindTag.Index) {
      const obj = callKind.obj;
      const name = callKind.index.asIdent();
      if (name !== null) {
        object = obj;
        method = name.bytes();
      } else {
        return;
      }
    } else {
      return;
    }
    const at = positionFrom(0, 9, i => isText(method, PREFER_REFLECT_METHODS_AT_HAND[i][0]));
    if (at === null) return;
    if ((this.exceptions & ((1 << at) & 0xffff)) !== 0 || object.isIdent("Reflect")) return;
    const [, existing, substitute] = PREFER_REFLECT_METHODS_AT_HAND[at];
    cx.report(e, PREFER_REFLECT).data("existing", existing).data("substitute", substitute).drop();
  }

  checkUnary(e: Expr, cx: Pinned<Cx<PreferReflect>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete && kind.operand.tag() !== ExprTag.Ident) {
      cx.report(e, PREFER_REFLECT).data("existing", "the delete keyword").data("substitute", "Reflect.deleteProperty").drop();
    }
  }

  static new(options: Lasting<Json[]>): PreferReflect {
    const exceptions = pinned(objectStrings(optionsObject(options, 0), "exceptions"));
    let bits: u16 = 0;
    for (let i = 0; i < 9; i++) {
      const [x] = PREFER_REFLECT_METHODS_AT_HAND[i];
      if (exceptions.all().includes(x)) bits |= (1 << i) & 0xffff;
    }
    return new PreferReflect(bits, exceptions.all().includes("delete"));
  }

  narrow(given: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Call]));
    if (this.allowsDelete) return on.copy();
    return on.withExprs([ExprTag.Unary]);
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferReflect>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Call) {
      this.checkCall(e, cx);
      return;
    }
    if (tag === ExprTag.Unary) this.checkUnary(e, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_REFLECT: Message = Message.new("preferReflect", "Avoid using {{existing}}, instead use {{substitute}}.");
