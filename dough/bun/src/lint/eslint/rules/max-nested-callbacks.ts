"use on demand";
"use among threads";
import { usizeOfFloat } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import type { Func } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import {
  objectBoolOr,
  objectHas,
  objectUsize as lintOptionsObjectUsize,
  optionsNumber as lintOptionsOptionsNumber,
  optionsObject,
} from "../../options.ts";
import { Kind, Message, Meta, NODE_TAGS_FUNC, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { getFunctionHeadLoc } from "../../utils/ast-utils.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import { ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce a maximum depth that callbacks can be nested. */
export class MaxNestedCallbacks implements Value {
  constructor(
    /** `null` for `{ "maximum": 0 }` without `max`, where upstream compares against `undefined`. */
    readonly max: usize | null,
    readonly checkConstructorCallCallbacks: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("max-nested-callbacks", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Fn]).withEnter(NODE_TAGS_FUNC).withExit(NODE_TAGS_FUNC);
  }

  /**
   * A callee counts too. Every function expression decrements the depth on exit, even one that wasn't counted on
   * entry, so everything after such a function is one level less deep.
   */
  enterBefore10(node: Node, cx: Pinned<Cx<MaxNestedCallbacks, Pinned<State>>>): void {
    const max = this.max;
    const func = asFunctionExpression(node);
    if (!(max !== null && func !== null)) return;
    const owner = func.owner();
    if (owner.kind === NodeKind.Expr) {
      const e = owner.value;
      if (e.tag() === ExprTag.Fn) {
        const parent = e.parent();
        if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Call) cx.state.depth++;
      }
    }
    const depth = cx.state.depth;
    if (depth > max) cx.report(func.estreeSpan(), EXCEED).data<usize>("num", depth).data<usize>("max", max).drop();
  }

  /** True if the function expression `e` is an argument of a call. */
  isCallback(e: Expr): boolean {
    // For oxlint a callee counts too, as does a function wrapped in `as T` and the like.
    if (e.file.language.isOxlint) {
      const iterator = nodeAncestors({ kind: NodeKind.Expr, value: e });
      const iterator2 = pinned(nodeAncestors({ kind: NodeKind.Expr, value: e }));
      let found: Node | null = null;
      for (let it = iterator2.next(); it !== null; it = iterator2.next()) {
        if (it.kind === NodeKind.Expr) {
          switch (it.value.tag()) {
            case ExprTag.As:
            case ExprTag.AsConst:
            case ExprTag.Satisfies:
            case ExprTag.NonNull:
            case ExprTag.Instantiation:
              continue;
          }
        }
        found = it;
        break;
      }
      if (found !== null && found.kind === NodeKind.Expr && found.value.tag() === ExprTag.Call) return true;
      return false;
    }
    const parent2 = e.parent();
    if (parent2.kind !== NodeKind.Expr) return false;
    const parent = parent2.value;
    const kind = parent.kind();
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      return !call.callee().eq2(e);
    }
    if (kind.kind === ExprKindTag.New) {
      const call = kind.value;
      return this.checkConstructorCallCallbacks && !call.callee().eq2(e);
    }
    return false;
  }

  static new(options: Lasting<Json[]>): MaxNestedCallbacks {
    const object = optionsObject(options, 0);
    const x = objectHas(object, "maximum") || objectHas(object, "max");
    let max: usize | null;
    if (x) {
      const objectUsize = lintOptionsObjectUsize(object, "maximum");
      max = objectUsize !== null && objectUsize !== 0 ? objectUsize : lintOptionsObjectUsize(object, "max");
    } else {
      const optionsNumber = lintOptionsOptionsNumber(options, 0);
      max = optionsNumber !== null ? usizeOfFloat(optionsNumber) : 10;
    }
    return new MaxNestedCallbacks(max, objectBoolOr(object, "checkConstructorCallCallbacks", false));
  }

  narrow(file: File): On {
    if (file.language.eslintMajor < 10) return On.new().withEnter(NODE_TAGS_FUNC).withExit(NODE_TAGS_FUNC);
    return On.new().withExprs([ExprTag.Fn]);
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<MaxNestedCallbacks, Pinned<State>>>): void {
    const self = this;
    const max = self.max;
    const func = e.asFn();
    if (!(max !== null && func !== null)) return;
    if (!self.isCallback(e)) return;
    // Walk outwards from function to function until one with a known depth.
    const known = cx.state.callbacks;
    const unknown_ = pinned(new Vec<Func>(96));
    let depth: usize = 0;
    const iterator: Pinned<Successors<Func>> = new Successors<Func>(func, it => it.enclosing());
    for (let outer = iterator.iteratorNext(); outer !== null; outer = iterator.iteratorNext()) {
      const at = outer.id;
      if (at < known.length) {
        const item = known.room[at];
        const x: usize | null = item >= 1 ? item - 1 : null;
        if (x !== null) {
          const known = x;
          depth = known;
          break;
        }
      }
      unknown_.push(outer);
    }
    const all = unknown_.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const outer = all[i];
      const owner = outer.owner();
      const isCallback = owner.kind === NodeKind.Expr && owner.value.tag() === ExprTag.Fn && self.isCallback(owner.value);
      depth += bitOf(isCallback);
      if (known.length <= outer.id) known.resize(outer.id + 1, 0);
      const at = outer.id;
      if (at < known.length) known.room[at] = depth + 1;
    }
    if (depth > max) {
      // oxlint reports the whole function.
      const reportSpan = cx.base.file.language.isOxlint ? func.estreeSpan() : getFunctionHeadLoc(func);
      cx.report(reportSpan, EXCEED).data<usize>("num", depth).data<usize>("max", max).drop();
    }
  }

  enter(node: Node, cx: Pinned<Cx<MaxNestedCallbacks, Pinned<State>>>): void {
    this.enterBefore10(node, cx);
  }

  exit(node: Node, cx: Pinned<Cx<MaxNestedCallbacks, Pinned<State>>>): void {
    "use inline";
    if (asFunctionExpression(node) !== null) cx.state.depth = Math.max(cx.state.depth - 1, 0);
  }
}

const EXCEED: Message = Message.new("exceed", "Too many nested callbacks ({{num}}). Maximum allowed is {{max}}.");

export class State implements Value {
  constructor(
    /**
     * By function index: one more than the number of callbacks among the function and its enclosing functions. 0 if
     * unknown.
     */
    readonly callbacks: Inline<Pinned<Vec<usize>>>,
    /** ESLint before 10 counts while it walks. */
    public depth: usize,
  ) {}

  moved(): State {
    return new State(this.callbacks.moved(), this.depth);
  }

  static default(): State {
    return new State(new Vec<usize>(), 0);
  }
}

/** Returns `node` as an ESLint `FunctionExpression` or `ArrowFunctionExpression`. */
function asFunctionExpression(node: Node): Func | null {
  if (node.kind === NodeKind.Func) {
    const func = node.value;
    if (func.hasBody()) {
      const kind = func.kind();
      if (!(kind === FnKind.Decl || kind === FnKind.StaticBlock)) return func;
    }
  }
  return null;
}
