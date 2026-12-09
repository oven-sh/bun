"use on demand";
"use among threads";
import { bytesNear } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1, letters } from "dough";
import { split } from "../../../bun-core/string/immutable.ts";
import { FnBodyKind, Param, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { PatTag } from "../../ast/pat.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectHas, objectStrings, optionsObject } from "../../options.ts";
import { asMemberExpression, getInnerExpression, isMethodCall } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { callExprMemberExprPropertySpan, doesExprMatchAnyPath_VecStringString } from "../unicorn.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const REDUCE_BIT: u32 = bitOfName("reduce");

/** Encourages using `Object.fromEntries` when converting an array of key-value pairs into an object. */
export class PreferObjectFromEntries implements Value {
  constructor(
    /** `a.b` is `["a", "b"]`. */
    readonly functions: Inline<Pinned<Vec<Pinned<Vec<string>>>>>,
    /** Listens to calls of `reduce` and of the last name of each entry in `functions`. */
    readonly on: Inline<Pinned<On>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-object-from-entries", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(options: Lasting<Json[]>): PreferObjectFromEntries {
    const options2 = optionsObject(options, 0);
    const functions = objectHas(options2, "functions")
      ? pinned(objectStrings(options2, "functions"))
      : pinned(vecOf(["_.fromPairs", "lodash.fromPairs"]));
    const all = functions.all();
    const functions2 = pinned(new Vec<Pinned<Vec<string>>>());
    functions2.reserve(all.length);
    for (const item of all) {
      const iterator = split(bytesNear(item), letters("."));
      const vec = pinned(new Vec<string>());
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) vec.push(isUtf8(next) ? latin1(next) : "");
      functions2.push(vec);
    }
    const all2 = functions2.all();
    let sum: Pinned<On> = On.new().methodCalls(["reduce"]);
    for (const item of all2) {
      if (item.length === 0) continue;
      const name = item.room[item.length - 1];
      sum = sum.methodCall(bytesNear(name)).functionCall(bytesNear(name));
    }
    return new PreferObjectFromEntries(functions2.moved(), sum.copy());
  }

  narrow(this: Pinned<PreferObjectFromEntries>, file: File): On {
    if (mentionsBit(file, REDUCE_BIT) || this.functions.all().some(x => x.length > 0 && mentionsBit(file, bitOfName(x.room[x.length - 1]))))
      return this.on.copy();
    return On.new();
  }

  onExpr(this: Pinned<PreferObjectFromEntries>, e: Expr, cx: Pinned<Cx<Pinned<PreferObjectFromEntries>>>): void {
    const it = e.asCall();
    if (it === null) return;
    const len = it.args().getLen(Expr);
    const call = (len === 1 || len === 2) && !it.isOptional() ? it : null;
    if (call === null) return;
    const callee = call.callee();
    const args = call.args();
    const first = args.first(Expr);
    const second = args.get(1, Expr);
    if (first === null) return;
    if (second === null) {
      if (
        first.tag() !== ExprTag.Spread &&
        asMemberExpression(callee)?.isOptional() !== true &&
        doesExprMatchAnyPath_VecStringString(callee, this.functions.all())
      ) {
        cx.report(callee, PREFER_OBJECT_FROM_ENTRIES).drop();
      }
      return;
    }
    const memberExpression = asMemberExpression(callee);
    if (
      !(memberExpression !== null && !memberExpression.isOptional()) ||
      !isMethodCall(call, null, ["reduce"], 2, 2) ||
      !isEmptyObject(getInnerExpression(second))
    )
      return;
    const fn = getInnerExpression(first).asFn();
    if (!(fn !== null && fn.isArrow() && !fn.isAsync())) return;
    const fnBody = fn.body();
    if (fnBody.kind !== FnBodyKind.Expr) return;
    const body = fnBody.value;
    const params = fn.params().first(Param);
    const firstParameter = params !== null && !params.isRest() && params.pat().tag() === PatTag.Ident ? params : null;
    const accumulator = firstParameter !== null ? firstParameter.pat().symbol() : null;
    if (accumulator === null) return;
    const body2 = getInnerExpression(body);
    const kind = body2.kind();
    let span: Span;
    if (kind.kind === ExprKindTag.Call && !body2.isChainRoot()) {
      const assign = kind.value;
      // `() => Object.assign(object, {key})`
      const args = assign.args().get(1, Expr);
      const source = args !== null ? getInnerExpression(args) : null;
      const exprKind = source !== null ? source.kind() : null;
      let hasSingleProperty: boolean = false;
      if (exprKind !== null && exprKind.kind === ExprKindTag.Object) {
        const properties = exprKind.value;
        if (properties.getLen(Prop) === 1) {
          const property2 = properties.first(Prop);
          if (property2 !== null && isPlainProperty(property2)) hasSingleProperty = true;
        }
      }
      if (!hasSingleProperty || !isMethodCall(assign, ["Object"], ["assign"], 2, 2)) return;
      const assignArgs = assign.args().first(Expr);
      if (!(assignArgs !== null && isSomeAnd(getInnerExpression(assignArgs).symbol(), symbol2 => symbol2.eq(accumulator)))) return;
      span = callExprMemberExprPropertySpan(body2);
    } else if (kind.kind === ExprKindTag.Object && kind.value.getLen(Prop) === 2) {
      const properties = kind.value;
      // `() => ({...object, key})`
      const it = properties.first(Prop);
      if (!(
        it !== null &&
        it.kind() === PropKind.Spread &&
        isSomeAnd(it.value(), expr2 => isSomeAnd(getInnerExpression(expr2).symbol(), symbol2 => symbol2.eq(accumulator)))
      ))
        return;
      const property2 = properties.get(1, Prop);
      if (!(property2 !== null && isPlainProperty(property2))) return;
      span = callExprMemberExprPropertySpan(e);
    } else {
      return;
    }
    // Excludes the write reference that the parameter's default value creates.
    const all = referenceList(accumulator.file).ofVariable(accumulator.index);
    const list = referenceList(accumulator.file).all.all();
    let count = 0;
    let count2 = 0;
    for (const item of all) {
      if (count2 >= 2) break;
      const it = new Reference(accumulator.file, list[item]);
      if (it.node().kind === NodeKind.Pat) continue;
      count2++;
      count++;
    }
    if (count === 1) cx.report(span, PREFER_OBJECT_FROM_ENTRIES).drop();
  }

  start(this: Pinned<PreferObjectFromEntries>, given: File): true | null {
    return true;
  }
}

const PREFER_OBJECT_FROM_ENTRIES: Message = Message.new("", "Prefer `Object.fromEntries` over manual object construction from entries.");

/** `{}`, `Object.create(null)` */
function isEmptyObject(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Object) return kind.value.isEmpty(Prop);
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    if (!(!e.isChainRoot() && isMethodCall(call, ["Object"], ["create"], 1, 1))) return false;
    const args = call.args().first(Expr);
    return args !== null && getInnerExpression(args).tag() === ExprTag.Null;
  }
  return false;
}

/** `key: value`, `key` */
function isPlainProperty(property: Prop): boolean {
  "use inline";
  const kind = property.kind();
  if (kind === PropKind.Init || kind === PropKind.Shorthand) return true;
  return false;
}
