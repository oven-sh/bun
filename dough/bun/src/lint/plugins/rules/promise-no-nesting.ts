"use on demand";
"use among threads";
import { Ref } from "../../../../rust/core.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type Call, Expr } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { isPromise } from "../oxlint/promise.ts";
import { THEN_OR_CATCH_BITS } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, type Scope, SemanticSymbol, referenceList, variables } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow nested `then()` or `catch()` statements. */
export class NoNesting implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "no-nesting", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["then", "catch"]);
  }

  static new(given: Lasting<Json[]>): NoNesting {
    return new NoNesting();
  }

  start(file: File): Pinned<State> | null {
    return THEN_OR_CATCH_BITS.some(x => mentionsBit(file, x)) ? State.default() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNesting, Pinned<State>>>): void {
    const callExpr = asThenOrCatch(e);
    if (callExpr === null) return;
    const node: Node = { kind: NodeKind.Expr, value: e };
    const isInsidePromise = (given: Node, ancestor: Node): true | null => {
      const ancestorExpr = nodeAsExpr(ancestor);
      const expr2 = ancestorExpr !== null && promiseNoNestingIsInsidePromise(ancestorExpr) ? ancestorExpr : null;
      return expr2 !== null || null;
    };
    if (cx.state.callbacks.find(node, isInsidePromise) === null) return;
    const closest = (given: Node, ancestor: Node): Expr | null => {
      const ancestorExpr = nodeAsExpr(ancestor);
      return ancestorExpr !== null && asThenOrCatch(ancestorExpr) !== null ? ancestorExpr : null;
    };
    const expr2 = cx.state.calls.find(node, closest);
    const closest2 = expr2 !== null ? expr2.asCall() : null;
    let holds: boolean;
    if (closest2 !== null) {
      const ref = new Ref<Pinned<Vec<Reference>> | null>(cx.state.references);
      const result = canSafelyUnnest(callExpr, closest2, ref);
      cx.state.references = ref.value;
      holds = result;
    } else {
      holds = true;
    }
    if (holds) cx.report(callExpr.callee().outerSpan(), NO_NESTING).drop();
  }
}

const NO_NESTING: Message = Message.new("", "Avoid nesting promises.");

export class State implements Value {
  constructor(
    /** Caches whether a node is inside a function passed to `then` or `catch`. */
    readonly callbacks: Inline<Pinned<AncestorMemo<true>>>,
    /** Caches the closest enclosing `then` or `catch` call. */
    readonly calls: Inline<Pinned<AncestorMemo<Expr>>>,
    /** All the file's references in source order. Collected lazily. */
    public references: Pinned<Vec<Reference>> | null,
  ) {}

  moved(): State {
    return new State(this.callbacks.moved(), this.calls.moved(), this.references);
  }

  static default(): State {
    "use inline";
    return new State(AncestorMemo.default(), AncestorMemo.default(), null);
  }
}

function asThenOrCatch(e: Expr): Call | null {
  const it = e.asCall();
  const call = it !== null ? (isPromise(it)?.isAny(["then", "catch"]) === true ? it : null) : null;
  return call;
}

/** True if it's a function passed to `then` or `catch`. */
function promiseNoNestingIsInsidePromise(e: Expr): boolean {
  if (!(e.tag() === ExprTag.Fn && !e.isParenthesized())) return false;
  const expr = nodeAsExpr(e.parent());
  const call = expr !== null ? asThenOrCatch(expr) : null;
  return call !== null && !call.callee().eq2(e);
}

/** True if the first argument of `cbCallExpr` doesn't refer to anything that a callback of `closest` declares. */
function canSafelyUnnest(cbCallExpr: Call, closest: Call, references: Ref<Pinned<Vec<Reference>> | null>): boolean {
  const args = cbCallExpr.args().first(Expr);
  const cbSpan = args !== null ? args.outerSpan() : null;
  if (cbSpan === null) return true;
  const callbacks = pinned(new Vec<[Scope | null, SemanticSymbol | null]>(64));
  for (const arg of closest.args().each(Expr)) {
    if (arg.isParenthesized()) continue;
    const it = arg.asFn();
    if (it === null) continue;
    callbacks.push([it.scope(), it.symbol()]);
  }
  if (callbacks.length === 0) return true;
  // The references are in source order.
  if (references.value === null) {
    const self = closest.callee().file;
    const list = referenceList(self).all.all();
    const vec = pinned(new Vec<Reference>());
    vec.reserve(list.length);
    for (const item of list) vec.push(new Reference(self, item));
    references.value = vec;
  }
  const references2 = references.value;
  const first = partitionPoint(references2.room, 0, references2.length, it => it.spannedSpan().start < cbSpan.start);
  const end = partitionPoint(references2.room, 0, references2.length, it => it.spannedSpan().start < cbSpan.end);
  const inArgument: Lasting<Reference[]> = first <= end && end <= references2.length ? subarray(references2.room, first, end) : [];
  // Scan either the references inside the argument or the references to what the callbacks declare, whichever are
  // fewer. Otherwise nested calls would rescan the same references, and calls in one callback would rescan the same
  // variables.
  let fewerThan: usize = inArgument.length;
  const scopes = callbacks.all();
  let found: boolean = true;
  outer: for (const part of scopes) {
    const scope = part[0];
    const scopes2: Lasting<Scope[]> = scope !== null ? [scope] : [];
    const partSymbol = part[1];
    const symbols: Lasting<SemanticSymbol[]> = partSymbol !== null ? [partSymbol] : [];
    for (const part of scopes2) {
      const file = part.file;
      const [from, end]: [usize, usize] = variables(file).rangeOfScope(part.id);
      for (let i = from; i < end; i++) {
        const symbol2 = SemanticSymbol.at(file, i >>> 0);
        if (symbol2.isImplicitArguments()) continue;
        const ofVariable = referenceList(symbol2.file).ofVariable(symbol2.index);
        referenceList(symbol2.file).all.all();
        const ofVariable2 = referenceList(symbol2.file).ofVariable(symbol2.index);
        referenceList(symbol2.file).all.all();
        const count = ofVariable2.length + 1;
        const isLess = count <= fewerThan;
        fewerThan = Math.max(fewerThan - count, 0);
        if (!isLess) {
          found = false;
          break outer;
        }
      }
    }
    for (const symbol2 of symbols) {
      if (symbol2.isImplicitArguments()) continue;
      const ofVariable = referenceList(symbol2.file).ofVariable(symbol2.index);
      referenceList(symbol2.file).all.all();
      const ofVariable2 = referenceList(symbol2.file).ofVariable(symbol2.index);
      referenceList(symbol2.file).all.all();
      const count = ofVariable2.length + 1;
      const isLess = count <= fewerThan;
      fewerThan = Math.max(fewerThan - count, 0);
      if (!isLess) {
        found = false;
        break outer;
      }
    }
  }
  if (found) {
    // For oxlint a function expression's name is declared inside the function.
    const scopes = callbacks.all();
    let holds: boolean = false;
    outer: for (const part of scopes) {
      const scope = part[0];
      const scopes2: Lasting<Scope[]> = scope !== null ? [scope] : [];
      const partSymbol = part[1];
      const symbols: Lasting<SemanticSymbol[]> = partSymbol !== null ? [partSymbol] : [];
      for (const part of scopes2) {
        const file = part.file;
        const [from, end]: [usize, usize] = variables(file).rangeOfScope(part.id);
        for (let i = from; i < end; i++) {
          const symbol2 = SemanticSymbol.at(file, i >>> 0);
          if (symbol2.isImplicitArguments()) continue;
          const ofVariable = referenceList(symbol2.file).ofVariable(symbol2.index);
          const list = referenceList(symbol2.file).all.all();
          const found = ofVariable.some(item => {
            const usage = new Reference(symbol2.file, list[item]);
            return cbSpan.contains(usage.span()) && usage.node().kind !== NodeKind.Pat;
          });
          if (found) {
            holds = true;
            break outer;
          }
        }
      }
      for (const symbol2 of symbols) {
        if (symbol2.isImplicitArguments()) continue;
        const ofVariable = referenceList(symbol2.file).ofVariable(symbol2.index);
        const list = referenceList(symbol2.file).all.all();
        const found = ofVariable.some(item => {
          const usage = new Reference(symbol2.file, list[item]);
          return cbSpan.contains(usage.span()) && usage.node().kind !== NodeKind.Pat;
        });
        if (found) {
          holds = true;
          break outer;
        }
      }
    }
    return !holds;
  }
  let holds: boolean = false;
  for (const item of inArgument) {
    let cbSpanHolds: boolean = cbSpan.contains(item.span()) && item.node().kind !== NodeKind.Pat;
    if (cbSpanHolds) {
      const symbol2 = item.symbol();
      if (symbol2 !== null) {
        let isImplicitArguments = !symbol2.isImplicitArguments();
        if (isImplicitArguments) {
          const found = callbacks.all().some(item => {
            const scope = item[0];
            return (scope !== null && scope.eq2(symbol2.scope())) || (item[1] !== null && item[1].eq(symbol2));
          });
          isImplicitArguments = found;
        }
        cbSpanHolds = isImplicitArguments;
      } else {
        cbSpanHolds = false;
      }
    }
    if (cbSpanHolds) {
      holds = true;
      break;
    }
  }
  return !holds;
}
