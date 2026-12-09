"use on demand";
"use among threads";
import { type Bytes, bytesNear, isSame, isText } from "../../../../rust/bytes.ts";
import { Vec, mappedList, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u128Cmp } from "../../../common/answers.ts";
import { Class, Func, Member, Modifier, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeSpan } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { getPropertyName, nameOfKey } from "../util-ast.ts";
import { isPureComponent } from "../util-component-util.ts";
import { Components } from "../util-components.ts";
import { AT_END, Queue, atEnter } from "../util-components-list.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { ScopeKind, nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { OfSpanSpan, type Span } from "../../span.ts";
import { isFunctionWithBody } from "../../utils/ast-utils.ts";
import { estreeTypeName } from "../../utils/estree-compat.ts";
import { bitOfName, bitsOfNames } from "../../../model/lint/source.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const MIXINS_BIT: u32 = bitOfName("mixins");

const PURE_RENDER_MIXIN_BIT: u32 = bitOfName("PureRenderMixin");

const SHOULD_COMPONENT_UPDATE_ETC_BITS: Lasting<u32[]> = bitsOfNames(["shouldComponentUpdate", "#shouldComponentUpdate"]);

/** Enforce React components to have a shouldComponentUpdate method */
export class RequireOptimization implements Value {
  constructor(readonly allowDecorators: Pinned<Vec<Bytes>>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "require-optimization", Kind.None).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): RequireOptimization {
    const allowDecorators = pinned(objectStrings(optionsObject(options, 0), "allowDecorators"));
    return new RequireOptimization(mappedList<string, Bytes>(allowDecorators.all(), item => bytesNear(item)));
  }

  start(file: File): true | null {
    return Components.mayHaveAny(file) || null;
  }

  finish(cx: Pinned<Cx<RequireOptimization>>): void {
    const self = this;
    const file = cx.base.file;
    // Nothing this rule records in the list changes what counts as a component. So compute the final list first:
    // only nodes inside one of those components matter to the listeners below.
    const components = pinned(Components.new(file));
    components.finish();
    const list = pinned(components.getList());
    // Stateless Functional Components cannot be optimized (yet). A function is a component from its start, which is
    // where upstream's function listener marks it.
    const hasClasses = file.hasClasses();
    list.retain(given => {
      const node = components.component(given).node;
      if (node.kind === NodeKind.Func) {
        const func = node.value;
        return hasClasses && isFunctionInClass(func);
      }
      return true;
    });
    if (list.length === 0) return;
    const outermost = mappedList<u32, Span>(list.all(), item => nodeSpan(components.component(item).node));
    sortSliceUnstableByKey(outermost.all(), it => it.sortKey(0, 0), u128Cmp);
    outermost.dedupAt((i, k) => outermost.room[k].contains(outermost.room[i]));
    // Upstream's listeners.
    const pragmas = components.getPragmas();
    const queue = pinned(Queue.default());
    const end = file.hir.fns.length;
    for (let i = 0; i < end; i++) {
      const it = Func.fromRaw(file, i >>> 0);
      if (!it.isInTree()) continue;
      if (!isFunctionWithBody(it)) continue;
      const span = it.spannedSpan();
      const after = partitionPoint(outermost.room, 0, outermost.length, it => it.start <= span.start);
      let span2: Span | null;
      if (after >= 1) {
        const at = after - 1;
        span2 = at < outermost.length ? outermost.room[at] : null;
      } else {
        span2 = null;
      }
      if (!(span2 !== null && span2.contains(span))) continue;
      if (!(hasClasses && isFunctionInClass(it))) {
        const node: Node = { kind: NodeKind.Func, value: it };
        queue.push(atEnter(node), 0, node);
      }
    }
    // Upstream treats `#shouldComponentUpdate` like `shouldComponentUpdate`.
    const mentionsScu = SHOULD_COMPONENT_UPDATE_ETC_BITS.some(x => mentionsBit(file, x));
    const fileEnd = file.hir.classes.length;
    for (let i = 0; i < fileEnd; i++) {
      const class_ = Class.fromRaw(file, i >>> 0);
      if (!class_.isInTree()) continue;
      const span = class_.spannedSpan();
      const after = partitionPoint(outermost.room, 0, outermost.length, it => it.start <= span.start);
      let span2: Span | null;
      if (after >= 1) {
        const at = after - 1;
        span2 = at < outermost.length ? outermost.room[at] : null;
      } else {
        span2 = null;
      }
      if (!(span2 !== null && span2.contains(span))) continue;
      if (isClassDeclaration({ kind: NodeKind.Class, value: class_ })) {
        const found = class_.modifiers().some(Modifier, modifier => {
          const it = modifier.decorator();
          if (it === null) return false;
          return isPureRenderDecorator(it) || self.isCustomDecorator(it);
        });
        if (found || isPureComponent(class_, pragmas)) {
          const node: Node = { kind: NodeKind.Class, value: class_ };
          queue.push(atEnter(node), 0, node);
        }
      }
      if (!mentionsScu) continue;
      for (const member of class_.members().each(Member)) {
        const method: Node = { kind: NodeKind.Member, value: member };
        const name = getPropertyName(method);
        if (name !== null && isScuDeclared(name) && estreeTypeName(method) === "MethodDefinition") queue.push(atEnter(method), 0, method);
      }
    }
    if (mentionsScu || (mentionsBit(file, MIXINS_BIT) && mentionsBit(file, PURE_RENDER_MIXIN_BIT))) {
      for (const item of file.exprsOf(ExprTag.Object)) {
        const object2 = groupedExpr(file, item);
        const span = object2.spannedSpan();
        const after = partitionPoint(outermost.room, 0, outermost.length, it => it.start <= span.start);
        let span2: Span | null;
        if (after >= 1) {
          const at = after - 1;
          span2 = at < outermost.length ? outermost.room[at] : null;
        } else {
          span2 = null;
        }
        if (!(span2 !== null && span2.contains(span))) continue;
        const kind = object2.kind();
        if (kind.kind === ExprKindTag.Object) {
          const properties = kind.value;
          if (properties.some(Prop, property => isScuOrPureRenderDeclared(property)) && !object2.isAssignmentTarget()) {
            const node: Node = { kind: NodeKind.Expr, value: object2 };
            queue.push(atEnter(node), 0, node);
          }
        }
      }
    }
    // They run in ESLint's traversal order, because what counts as a component depends on the code before it.
    const walk = pinned(Components.new(file));
    const hasScu = pinned(HashSet.default2<Span, typeof OfSpanSpan>(OfSpanSpan));
    for (let event = queue.popUntil(AT_END); event !== null; event = queue.popUntil(AT_END)) {
      walk.advance(event.at);
      const walkSet = walk.set(event.node);
      hasScu.extend2(walkSet !== null ? walk.component(walkSet).span() : null);
    }
    for (const item of list.all()) {
      const at = components.component(item).span();
      if (!hasScu.has(at)) cx.report(at, NO_SHOULD_COMPONENT_UPDATE).drop();
    }
  }

  /** The test upstream's `hasCustomDecorator` applies to a decorator's expression. */
  isCustomDecorator(expression: Expr): boolean {
    const name = expression.asIdent();
    return name !== null && this.allowDecorators.all().some(x => isSame(x, name.bytes()));
  }
}

const NO_SHOULD_COMPONENT_UPDATE: Message = Message.new(
  "noShouldComponentUpdate",
  "Component is not optimized. Please add a shouldComponentUpdate method.",
);

/** The test upstream's `hasPureRenderDecorator` applies to a decorator's expression. */
function isPureRenderDecorator(expression: Expr): boolean {
  const kind = expression.kind();
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return false;
  const call = kind.value;
  const callee = call.callee();
  if (!(!expression.isChainRoot() && isMemberCalled(callee, "decorate") && callee.object()?.isIdent("reactMixin") === true)) return false;
  const args = call.args().first(Expr);
  return args !== null && args.isIdent("PureRenderMixin");
}

/** Upstream's `isSCUDeclared`, for a key's `name`. */
function isScuDeclared(name: Bytes): boolean {
  return isText(name, "shouldComponentUpdate");
}

/** `isSCUDeclared(property.key) || isPureRenderDeclared(property)` */
function isScuOrPureRenderDeclared(property: Prop): boolean {
  const key = property.key();
  const name = key !== null ? nameOfKey(key) : null;
  if (name === null) return false;
  if (isScuDeclared(name)) return true;
  if (!isText(name, "mixins")) return false;
  const expr = property.value();
  const exprKind = expr !== null ? expr.kind() : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Array) {
    const elements = exprKind.value;
    if (elements.some(Expr, element => element.isIdent("PureRenderMixin"))) return true;
  }
  return false;
}

function isClassDeclaration(node: Node): boolean {
  return estreeTypeName(node) === "ClassDeclaration";
}

function isFunctionInClass(func: Func): boolean {
  const iterator = pinned(nodeScope({ kind: NodeKind.Func, value: func }).chain());
  let found: boolean = false;
  for (let iteratorScope = iterator.iteratorNext(); iteratorScope !== null; iteratorScope = iterator.iteratorNext()) {
    if (iteratorScope.kind() === ScopeKind.Class && isClassDeclaration(iteratorScope.node())) {
      found = true;
      break;
    }
  }
  return found;
}
