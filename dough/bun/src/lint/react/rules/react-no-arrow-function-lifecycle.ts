"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import { FnBodyKind, type Func, type Key, type Member, Param, type Prop } from "../../ast/decl.ts";
import { type Iter, slice } from "../../ast/index.ts";
import { nodeSpan } from "../../ast/node.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import {
  type Property,
  PropertyKind,
  getComponentProperties,
  propertyIsStatic,
  propertyKey,
  propertyName as reactUtilAstPropertyName,
  propertyNode,
  propertyValue,
} from "../util-ast.ts";
import { Components } from "../util-components.ts";
import { INSTANCE, STATIC } from "../util-lifecycle-methods.ts";
import { getCreateClassFromContext, mentionsCreateClass as reactUtilPragmaMentionsCreateClass } from "../util-pragma.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { commentsAfter, commentsBefore } from "../../tokens/index.ts";
import { isPropertyDefinition } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Lifecycle methods should be methods on the prototype, not class fields */
export class NoArrowFunctionLifecycle implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-arrow-function-lifecycle", Kind.None).withFixable(Fixable.Code).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().getMembers().props().finish();
  }

  static new(given: Lasting<Json[]>): NoArrowFunctionLifecycle {
    return new NoArrowFunctionLifecycle();
  }

  narrow(file: File): On {
    const on = pinned(On.new().getMembers().finish());
    if (mentionsCreateClass(file)) return on.props();
    return on.copy();
  }

  start(file: File): boolean | null {
    return !((file.hasClasses() || mentionsCreateClass(file)) && Components.mayHaveAny(file)) && null;
  }

  onMember(member: Member, cx: Pinned<Cx<NoArrowFunctionLifecycle, boolean>>): void {
    "use inline";
    cx.state = cx.state || arrowFunctionOfLifecycleMethod({ kind: PropertyKind.Member, value: member }) !== null;
  }

  onProp(prop: Prop, cx: Pinned<Cx<NoArrowFunctionLifecycle, boolean>>): void {
    "use inline";
    cx.state = cx.state || arrowFunctionOfLifecycleMethod({ kind: PropertyKind.Prop, value: prop }) !== null;
  }

  finish(cx: Pinned<Cx<NoArrowFunctionLifecycle, boolean>>): void {
    if (!cx.state) return;
    const components = pinned(Components.new(cx.base.file));
    components.finish();
    for (const id of components.getList().all()) {
      for (const node of getComponentProperties(components.component(id).node).all()) {
        const value = arrowFunctionOfLifecycleMethod(node);
        if (value !== null) {
          const key = propertyKey(node);
          if (key !== null) {
            const propertyName = reactUtilAstPropertyName(node);
            if (propertyName !== null) {
              const gone = pinned(
                cx
                  .report(propertyNode(node), LIFECYCLE)
                  .data("propertyName", propertyName)
                  .fix(fixer => fix(fixer, node, key, value)),
              );
              gone.drop();
            }
          }
        }
      }
    }
  }
}

const LIFECYCLE: Message = Message.new(
  "lifecycle",
  "{{propertyName}} is a React lifecycle method, and should not be an arrow function or in a class field. Use an instance method instead.",
);

function mentionsCreateClass(file: File): boolean {
  "use inline";
  return reactUtilPragmaMentionsCreateClass(file, getCreateClassFromContext(file));
}

/**
 * Returns `node.value`, if upstream's `reportNoArrowFunctionLifecycle` reports `node`. Upstream throws on an
 * `accessor`.
 */
function arrowFunctionOfLifecycleMethod(node: Property): Func | null {
  const expr = propertyValue(node);
  if (expr === null) return null;
  const fn = expr.asFn();
  if (!(fn !== null && fn.isArrow())) return null;
  if (node.kind === PropertyKind.Member && !isPropertyDefinition(node.value)) return null;
  const methods: Lasting<string[]> = propertyIsStatic(node) ? [STATIC[0]] : INSTANCE;
  const propertyName = reactUtilAstPropertyName(node);
  if (propertyName === null) return null;
  return methods.some(x => isText(propertyName, x)) ? fn : null;
}

function fix(fixer: File, node: Property, key: Key, value: Func): Pinned<Fix> | null {
  "use cold";
  // upstream's `getRuleText`
  const replacement = node.kind === PropertyKind.Prop ? pinned(Buf.ofText(": function(")) : pinned(Buf.ofText("("));
  const thisParam = value.thisParam();
  const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const iterator: Pinned<Iter<Param>> = value.params().intoIter();
  let count = 0;
  for (const item of all) {
    const i = count++;
    if (i > 0) replacement.addShort(0x202cn, 2);
    if (!item.isRest() && item.default() === null) {
      const name = item.pat().asIdent();
      if (name !== null) replacement.add(name.bytes());
    }
  }
  for (let param: Param | null = iterator.next(Param); param !== null; param = iterator.next(Param)) {
    const i = count++;
    if (i > 0) replacement.addShort(0x202cn, 2);
    // Only an `Identifier` has a `name`.
    if (!param.isRest() && param.default() === null) {
      const name = param.pat().asIdent();
      if (name !== null) replacement.add(name.bytes());
    }
  }
  replacement.addShort(0x2029n, 2);
  const key2 = key.innerSpan(fixer);
  const body2 = value.body();
  if (body2.kind !== FnBodyKind.Expr) {
    const bodySpan = value.bodySpan();
    if (bodySpan === null) return null;
    return fixerReplace<Span, Pinned<Buf>>(fixer, key2.between(bodySpan), replacement);
  }
  const body = body2.value;
  replacement.addText("{ return ");
  const iterator2 = pinned(commentsBefore(fixer, body));
  for (let comment = iterator2.next(); comment !== null; comment = iterator2.next()) replacement.add(comment.text());
  replacement.add(body.text());
  let last = body.span();
  const iterator3 = pinned(commentsAfter(fixer, body));
  for (let comment = iterator3.next(); comment !== null; comment = iterator3.next()) {
    replacement.add(comment.text());
    last = comment.span();
  }
  replacement.addShort(0x7d203bn, 3);
  // Include the parenthesis after an object literal.
  const isWrapped = body.tag() === ExprTag.Object;
  const hasSemi = isText(slice(fixer, Span.after(value.estreeSpan(), nodeSpan(propertyNode(node)).end)), ";");
  return fixerReplace<Span, Pinned<Buf>>(
    fixer,
    Span.after(key2, (((last.end + bitOf(isWrapped)) >>> 0) + bitOf(hasSemi)) >>> 0),
    replacement,
  );
}
