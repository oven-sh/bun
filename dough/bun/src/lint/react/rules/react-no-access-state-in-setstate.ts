"use on demand";
"use among threads";
import { orderOfBytes } from "../../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd, unreachable } from "../../../../rust/core.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { bitOf, letters, subarray } from "dough";
import { sortSliceByKey, sortSliceUnstable2 } from "../../../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2, u8sAndUsizeAndU32CmpOrd2 } from "../../../common/answers.ts";
import { OfMaybeBytes } from "../../../common/manuals.ts";
import { OF_TEXT_TABLE } from "../../../common/tables.ts";
import { Modifier } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsExpr, nodeEq, nodeSpan } from "../../ast/node.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { SET_STATE_OR_SET_STATE_BITS, STATE_OR_STATE_BITS } from "./tables.ts";
import { getPropertyName, getPropertyNameNode } from "../util-ast.ts";
import { Pragmas, getParentEs5Component, getParentEs6Component } from "../util-component-util.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isMemberExpression } from "../../utils/ast-utils.ts";
import { estreeParent, estreeTypeName, normalize } from "../../utils/estree-compat.ts";
import { fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow when this.state is accessed within setState */
export class NoAccessStateInSetstate implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-access-state-in-setstate", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoAccessStateInSetstate {
    return new NoAccessStateInSetstate();
  }

  start(file: File): true | null {
    return (SET_STATE_OR_SET_STATE_BITS.some(x => mentionsBit(file, x)) && STATE_OR_STATE_BITS.some(x => mentionsBit(file, x))) || null;
  }

  finish(cx: Pinned<Cx<NoAccessStateInSetstate>>): void {
    const file = cx.base.file;
    const states = pinned(new Vec<Expr>());
    const patterns = pinned(new Vec<Pat>());
    const firstArguments = FirstArguments.default();
    for (const Thi of file.exprsOf(ExprTag.This)) {
      const this_ = groupedExpr(file, Thi);
      const parent = this_.parent();
      if (parent.kind === NodeKind.Expr && parent.value.object()?.eq2(this_) === true) {
        const member = parent.value;
        const propertyName = getPropertyName({ kind: NodeKind.Expr, value: member });
        if (propertyName !== null && isText(propertyName, "state")) {
          states.push(member);
        } else if (propertyName !== null && isText(propertyName, "setState")) {
          const parent = member.parent();
          if (parent.kind === NodeKind.Expr) {
            const call = parent.value;
            if (call.callee()?.eq2(member) === true && isSetStateCall(call)) {
              const call2 = call.asCall();
              const first = call2 !== null ? call2.args().first(Expr) : null;
              if (first !== null) {
                firstArguments.starts.push(first.span().start);
                firstArguments.ends.push(first.span().end);
              }
            }
          }
        }
      } else if (parent.kind === NodeKind.VarDecl) {
        const declarator = parent.value;
        if (declarator.pat().tag() === PatTag.Object) patterns.push(declarator.pat());
      }
    }
    if (firstArguments.starts.length === 0 || (states.length === 0 && patterns.length === 0)) return;
    sortSliceUnstable2(firstArguments.starts.all());
    sortSliceUnstable2(firstArguments.ends.all());
    const pragmas = Pragmas.new(file);
    const events = pinned(new Vec<Event>());
    const vars = pinned(new Vec<Variable>());
    const enclosingMemo = pinned(AncestorMemo.default<Enclosing>());
    // `isClassComponent` needs the scopes, so it's checked last.
    for (const node of states.all()) {
      const enclosing = enclosingMemo.findWith({ kind: NodeKind.Expr, value: node }, estreeParent, enclosingFromAncestor);
      if (enclosing !== null && enclosing.kind === EnclosingKind.SetState && isClassComponent(node, pragmas)) {
        cx.report(node, USE_CALLBACK).drop();
      } else if (enclosing !== null && enclosing.kind === EnclosingKind.Method) {
        const methodName = enclosing.value;
        events.push({ kind: EventKind.State, first: node, second: methodName });
      } else if (enclosing !== null && enclosing.kind === EnclosingKind.Variable && enclosing.value !== null) {
        const variableName = enclosing.value;
        if (isClassComponent(node, pragmas)) {
          vars.push(
            new Variable(variableName, nodeScope({ kind: NodeKind.Expr, value: node }).id, /* since */ node.span().start, node.span()),
          );
        }
      }
    }
    for (const pattern of patterns.all()) {
      const kind = pattern.kind();
      if (kind.kind !== PatKindTag.Object) continue;
      const properties = kind.value;
      for (const property of properties.each(PatProp)) {
        const property2: Node = { kind: NodeKind.PatProp, value: property };
        const propertyName = getPropertyName(property2);
        if (propertyName !== null && isText(propertyName, "state")) {
          const node = getPropertyNameNode(property2);
          if (node !== null) {
            const scope = nodeScope({ kind: NodeKind.Pat, value: pattern }).id;
            vars.push(new Variable(/* variableName */ letters("state"), scope, /* since */ pattern.span().start, node));
          }
        }
      }
    }
    if (events.length !== 0) followMethods(events, firstArguments, pragmas, cx);
    if (vars.length !== 0) followVars(vars.all(), firstArguments, cx);
  }
}

const USE_CALLBACK: Message = Message.new("useCallback", "Use callback in setState when referencing the previous state.");

function isSetStateCall(node: Expr): boolean {
  const call = node.asCall();
  if (call === null) return false;
  const callee = call.callee();
  return isMemberCalled(callee, "setState") && isSomeAnd(callee.object(), object2 => object2.tag() === ExprTag.This);
}

function isClassComponent(node: Expr, pragmas: Pragmas): boolean {
  "use inline";
  const node2: Node = { kind: NodeKind.Expr, value: node };
  return getParentEs6Component(node2, pragmas) !== null || getParentEs5Component(node2, pragmas) !== null;
}

/** `"key" in parent && parent.key`, for the parent of the `FunctionExpression` `function`. */
function hasKey(parent: Node, function_: Node): boolean {
  switch (parent.kind) {
    case NodeKind.Member: {
      const member = parent.value;
      // A decorator's parent is a `Decorator`.
      const found = member.modifiers().some(Modifier, modifier => {
        const decorator = modifier.decorator();
        if (decorator === null) return false;
        return nodeEq(normalize({ kind: NodeKind.Expr, value: decorator }), function_);
      });
      return !found;
    }
    case NodeKind.Prop:
      return estreeTypeName(parent) === "Property";
    case NodeKind.PatProp: {
      const property = parent.value;
      // A default value's parent is an `AssignmentPattern`.
      const expr = property.default();
      return !(expr !== null && nodeEq(normalize({ kind: NodeKind.Expr, value: expr }), function_));
    }
    default:
      return false;
  }
}

/** The first relevant ancestor of a `this.state`. */
const enum EnclosingKind {
  /** A `this.setState` call that has it in its first argument. */
  SetState,
  /** A method, or a function that's a property's value, with its `key.name`. */
  Method,
  /** A `VariableDeclarator`, with its `id.name`. */
  Variable,
}
type Enclosing =
  | { readonly kind: EnclosingKind.SetState }
  | { readonly kind: EnclosingKind.Method; readonly value: Bytes | null }
  | { readonly kind: EnclosingKind.Variable; readonly value: Bytes | null };

/** Returns what `current`, the parent of `child`, is, if it's one of these. */
function enclosingFromAncestor(child: Node, current: Node): Enclosing | null {
  switch (current.kind) {
    case NodeKind.Expr: {
      const call = current.value;
      if (isSetStateCall(call)) {
        const call2 = call.asCall();
        if (call2 === null) return null;
        const first = call2.args().first(Expr);
        if (first === null) return null;
        return nodeEq(normalize({ kind: NodeKind.Expr, value: first }), child) ? { kind: EnclosingKind.SetState } : null;
      }
      break;
    }
    case NodeKind.Member:
      if (estreeTypeName(current) === "MethodDefinition") return { kind: EnclosingKind.Method, value: getPropertyName(current) };
      break;
    case NodeKind.Func:
      if (estreeTypeName(current) === "FunctionExpression") {
        const parent = estreeParent(current);
        return hasKey(parent, current) ? { kind: EnclosingKind.Method, value: getPropertyName(parent) } : null;
      }
      break;
    case NodeKind.VarDecl: {
      const declarator = current.value;
      if (estreeTypeName(current) === "VariableDeclarator") {
        const ident = declarator.pat().asIdent();
        return { kind: EnclosingKind.Variable, value: ident !== null ? ident.bytes() : null };
      }
      break;
    }
  }
  return null;
}

/** The sorted starts and the sorted ends of the first arguments of all `this.setState` calls. */
class FirstArguments implements Value {
  constructor(
    readonly starts: Pinned<Vec<u32>>,
    readonly ends: Pinned<Vec<u32>>,
  ) {}

  static default(): FirstArguments {
    "use inline";
    return new FirstArguments(new Vec<u32>(), new Vec<u32>());
  }

  /** Returns how many of them contain `offset`. Any two are either disjoint or nested. */
  countContaining(offset: u32): usize {
    const started = partitionPoint(this.starts.room, 0, this.starts.length, it => it <= offset);
    return Math.max(started - partitionPoint(this.ends.room, 0, this.ends.length, it => it <= offset), 0);
  }
}

/** Something that updates upstream's `methods` or looks a name up in it. */
const enum EventKind {
  /** A `this.state`, and the `methodName` it's stored under. */
  State,
  Call,
}
type Event =
  | { readonly kind: EventKind.State; readonly first: Expr; readonly second: Bytes | null }
  | { readonly kind: EventKind.Call; readonly value: Expr };

function eventSpan(self: Event): Span {
  "use inline";
  const node = self.kind === EventKind.State ? self.first : self.kind === EventKind.Call ? self.value : unreachable();
  return node.span();
}

/** An entry of `vars` that has a `variableName`. */
class Variable implements Value {
  constructor(
    readonly variableName: Bytes,
    /** The scope's id. */
    readonly scope: usize,
    /** The start of the node at which upstream adds it. */
    readonly since: u32,
    readonly node: Span,
  ) {}

  /** Returns the entries of `vars` with `identifier`'s name. `vars` is sorted by its fields in declaration order. */
  static withName(vars: Lasting<Variable[]>, identifier: Name | null): Lasting<Variable[]> {
    const name = identifier !== null ? identifier.bytes() : OF_TEXT_TABLE;
    const from = partitionPoint(vars, 0, vars.length, it => orderOfBytes(it.variableName, name) < 0);
    const rest: Lasting<Variable[]> = from <= vars.length ? subarray(vars, from) : [];
    const to = partitionPoint(rest, 0, rest.length, it => isSame(it.variableName, name));
    return to <= rest.length ? subarray(rest, 0, to) : [];
  }

  /** Returns the entries of `sameNameVars` in the scope `scope` that were added before `offset`. */
  static addedBefore(sameNameVars: Lasting<Variable[]>, scope: usize, offset: u32): Lasting<Variable[]> {
    const from = partitionPoint(sameNameVars, 0, sameNameVars.length, it => it.scope < scope);
    const rest: Lasting<Variable[]> = from <= sameNameVars.length ? subarray(sameNameVars, from) : [];
    const to = partitionPoint(rest, 0, rest.length, it => it.scope === scope && it.since < offset);
    return to <= rest.length ? subarray(rest, 0, to) : [];
  }
}

/**
 * Skips the `BinaryExpression`s around an identifier, then returns whether the result is its parent's `value` or
 * `object`.
 */
function isValueOrObject(current: Node, parent: Node): boolean | null {
  const current2 = nodeAsExpr(current);
  switch (parent.kind) {
    case NodeKind.Expr: {
      const above = parent.value;
      const kind = above.kind();
      if (kind.kind === ExprKindTag.Binary) {
        const op = kind.op;
        if (!(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma)) return null;
      }
      const aboveObject = above.object();
      return (
        (aboveObject === null || current2 === null ? aboveObject === null && current2 === null : aboveObject.eq2(current2)) &&
        isMemberExpression(above)
      );
    }
    case NodeKind.Prop: {
      const property = parent.value;
      const expr = property.value();
      return (
        (expr === null || current2 === null ? expr === null && current2 === null : expr.eq2(current2)) &&
        estreeTypeName(parent) === "Property"
      );
    }
    case NodeKind.Member: {
      const member = parent.value;
      const init = member.init();
      return init === null || current2 === null ? init === null && current2 === null : init.eq2(current2);
    }
    default:
      // A `with` statement's `object` is in a different scope.
      return false;
  }
}

/**
 * The `CallExpression` listener, for all calls in source order. `events`: what each `this.state` adds to `methods`, if
 * it's in a component.
 */
function followMethods(
  events: Pinned<Vec<Event>>,
  firstArguments: FirstArguments,
  pragmas: Pragmas,
  cx: Pinned<Cx<NoAccessStateInSetstate>>,
): void {
  // Only such a call can report.
  if (!cx.base.file.exprsOf(ExprTag.Call).some(x => firstArguments.countContaining(groupedExpr(cx.base.file, x).spannedSpan().start) > 0))
    return;
  events.retain(it => {
    if (it.kind === EventKind.State) {
      const node = it.first;
      if (isClassComponent(node, pragmas)) return true;
    }
    return false;
  });
  for (const item of cx.base.file.exprsOf(ExprTag.Call)) {
    const it = groupedExpr(cx.base.file, item);
    const callee = it.callee();
    if (!((callee !== null && callee.tag() === ExprTag.Ident) || firstArguments.countContaining(it.spannedSpan().start) > 0)) continue;
    events.push({ kind: EventKind.Call, value: it });
  }
  sortSliceByKey<Event, [u32, u32]>(events.all(), it => [eventSpan(it).start, eventSpan(it).end], u32AndReverseU32CmpOrd2);
  const methods = pinned(HashMap.default2<Bytes | null, Pinned<Vec<Span>>, typeof OfMaybeBytes>(OfMaybeBytes));
  const enclosingMethod = pinned(AncestorMemo.default<Bytes | null, Bytes | null | undefined>());
  for (const event of events.all()) {
    if (event.kind === EventKind.State) {
      const { first: node, second: methodName } = event;
      const spans = methods.getOrInsertWith(methodName, () => new Vec<Span>());
      spans.push(node.span());
      continue;
    }
    const node = event.value;
    const callee = node.callee();
    const name2 = callee !== null ? callee.asIdent() : null;
    const name = name2 !== null ? name2.bytes() : null;
    const isInSetState = firstArguments.countContaining(node.spannedSpan().start) > 0;
    const state = fxBuildHasherBuildHasher();
    state.writeIsize(bitOf(name !== null));
    if (name !== null) {
      state.writeUsize(name.length);
      state.write(name);
    }
    if (
      !(
        methods.rows.places.find(state.finish(), i => {
          const key = methods.rows.keys.room[i];
          return key === null || name === null ? key === null && name === null : isSame(key, name);
        }) !== null
      ) ||
      (name === null && !isInSetState) ||
      !isClassComponent(node, pragmas)
    ) {
      continue;
    }
    if (name !== null) {
      const methodName = enclosingMethod.find_2({ kind: NodeKind.Expr, value: node }, (given, current) =>
        current.kind === NodeKind.Member && estreeTypeName(current) === "MethodDefinition" ? getPropertyName(current) : undefined,
      );
      if (methodName !== undefined) {
        const state = fxBuildHasherBuildHasher();
        state.writeIsize(bitOf(name !== null));
        if (name !== null) {
          state.writeUsize(name.length);
          state.write(name);
        }
        const x = methods.rows.places.find(state.finish(), i => {
          const key = methods.rows.keys.room[i];
          return key === null || name === null ? key === null && name === null : isSame(key, name);
        });
        const found = x !== null ? pinned(methods.rows.values.room[x].clone()) : pinned(new Vec<Span>());
        const spans = methods.getOrInsertWith(methodName, () => new Vec<Span>());
        spans.add(found.all());
      }
    }
    if (isInSetState) {
      const state = fxBuildHasherBuildHasher();
      state.writeIsize(bitOf(name !== null));
      if (name !== null) {
        state.writeUsize(name.length);
        state.write(name);
      }
      const x = methods.rows.places.find(state.finish(), i => {
        const key = methods.rows.keys.room[i];
        return key === null || name === null ? key === null && name === null : isSame(key, name);
      });
      const spans: Lasting<Pinned<Vec<Span>>[]> = x !== null ? [methods.rows.values.room[x]] : [];
      for (const part of spans) {
        for (const node of part.all()) cx.report(node, USE_CALLBACK).drop();
      }
    }
  }
}

/** The `Identifier` listener, for every identifier in a first argument of `this.setState`. */
function followVars(vars: Lasting<Variable[]>, firstArguments: FirstArguments, cx: Pinned<Cx<NoAccessStateInSetstate>>): void {
  sortSliceByKey(vars, (it: Variable): [Bytes, usize, u32] => [it.variableName, it.scope, it.since], u8sAndUsizeAndU32CmpOrd2);
  const known = pinned(AncestorMemo.default<boolean>());
  for (const item of cx.base.file.exprsOf(ExprTag.Ident)) {
    const node = groupedExpr(cx.base.file, item);
    if (firstArguments.countContaining(node.span().start) === 0) continue;
    const sameNameVars = Variable.withName(vars, node.asIdent());
    if (sameNameVars.length !== 0 && known.find({ kind: NodeKind.Expr, value: node }, isValueOrObject) === true) {
      const identifier: Node = { kind: NodeKind.Expr, value: node };
      const start = nodeSpan(identifier).start;
      for (const variable of Variable.addedBefore(sameNameVars, nodeScope(identifier).id, start)) {
        const end = firstArguments.countContaining(start);
        for (let i = 0; i < end; i++) cx.report(variable.node, USE_CALLBACK).drop();
      }
    }
  }
  // A pattern's bindings aren't expressions, so they're handled here. A parameter comes before anything added in its
  // scope.
  for (const item of cx.base.file.stmtsOf(StmtTag.Var)) {
    const statement = Stmt.fromRaw(cx.base.file, item);
    if (firstArguments.countContaining(statement.span().start) === 0) continue;
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Var) continue;
    const declarators = kind.value;
    for (const declarator of declarators.each(VarDecl)) {
      declarator.pat().forEachBinding(name => {
        const parent = name.parent();
        if (parent.kind === NodeKind.PatProp && parent.value.default() === null && !parent.value.isRest()) {
          const sameNameVars = Variable.withName(vars, name.asIdent());
          const identifier: Node = { kind: NodeKind.Pat, value: name };
          const start = nodeSpan(identifier).start;
          for (const variable of Variable.addedBefore(sameNameVars, nodeScope(identifier).id, start)) {
            const end = firstArguments.countContaining(start);
            for (let i = 0; i < end; i++) cx.report(variable.node, USE_CALLBACK).drop();
          }
          return;
        }
      });
    }
  }
}
