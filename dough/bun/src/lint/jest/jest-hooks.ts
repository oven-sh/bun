"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText } from "../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../rust/core.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { debugText } from "../../../rust/texts.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { split } from "../../bun-core/string/immutable.ts";
import { sortSliceUnstableByKey } from "../../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2 } from "../../common/answers.ts";
import { OfMaybeAstNodeNode } from "../../common/manuals.ts";
import type { Expr } from "../ast/expr.ts";
import { type List, body } from "../ast/index.ts";
import type { Name } from "../ast/name.ts";
import "../ast/node.ts";
import { Stmt, VarDecl } from "../ast/stmt.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import {
  Arguments,
  type Ctx,
  type JestFnKind,
  JestFnKindTag,
  JestGeneralFnKind,
  type PossibleCall,
  PossibleJestNode,
  Runner,
  equalsJestFnKind,
  firstIdentifierOfChain,
  forEachCallNamedLike,
  getNodeNameVec,
  isTypeOfJestFnCall,
  mentionBits_4,
  mentionsAny,
  parseGeneralJestFnCall,
  possibleJestNodes,
  scopesOf,
} from "./jest.ts";
import { objectStrings, optionsObject } from "../options.ts";
import { isNullOrUndefined } from "../oxlint/ast-util.ts";
import { Message } from "../rule.ts";
import { type File, groupedExpr } from "../runner.ts";
import { findName } from "../source.ts";
import { Span } from "../span.ts";
import { AncestorMemo } from "../utils/ancestor-memo.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { ExprTag, VarKind } from "../../sema/hir.ts";
import type { Json } from "../../sema/json.ts";

const HOOKS: [string, string, string, string] = ["beforeAll", "beforeEach", "afterEach", "afterAll"];

const HOOKS_BITS: [u32, u32, u32, u32] = mentionBits_4(HOOKS);

const MENTIONS_HOOK_TABLE: Lasting<u32[]> = [HOOKS_BITS[0], HOOKS_BITS[1], HOOKS_BITS[2], HOOKS_BITS[3]];

const RUN_ONCE_TABLE: Lasting<string[]> = [HOOKS[0], HOOKS[1], HOOKS[2], HOOKS[3]];

/** True if the file mentions any hook name. */
export function mentionsHook(file: File): boolean {
  return mentionsAny(file, MENTIONS_HOOK_TABLE);
}

const NO_DUPLICATE_HOOKS: Message = Message.new("", 'Duplicate "{{hook_name}}" in describe block.');

export function noDuplicateHooksRunOnce(ctx: Ctx): void {
  const hookContexts = pinned(vecOf<[Span, Pinned<Vec<Bytes>>]>([[Span.new(0, 0xffffffff), new Vec<Bytes>(64)]]));
  // A stack of the file and then the enclosing `describe` calls, each with its hooks.
  const runner = ctx.runner;
  const it = possibleJestNodes(ctx.file, runner);
  const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
  const [originals, calls] = bytess;
  for (const call of calls) {
    const possibleJestNode = PossibleJestNode.of(ctx.file, runner, originals, call);
    const node = possibleJestNode.node;
    const jestFnCall = parseGeneralJestFnCall(ctx.file, possibleJestNode);
    if (jestFnCall === null) continue;
    while (hookContexts.length > 0 && !hookContexts.room[hookContexts.length - 1][0].contains(node.span())) {
      if (hookContexts.length > 0) hookContexts.pop();
    }
    if (equalsJestFnKind(jestFnCall.kind, { kind: JestFnKindTag.General, value: JestGeneralFnKind.Describe })) {
      hookContexts.push([node.span(), new Vec<Bytes>(64)]);
    } else if (equalsJestFnKind(jestFnCall.kind, { kind: JestFnKindTag.General, value: JestGeneralFnKind.Hook })) {
      const last = hookContexts.length - 1;
      if (hookContexts.length > 0) {
        const hooks = hookContexts.room[last][1];
        const name = jestFnCall.name;
        if (hooks.all().some(other => isSame(other, name))) {
          ctx.withReport(node, NO_DUPLICATE_HOOKS).data("hook_name", jestFnCall.name).drop();
        } else {
          hooks.push(jestFnCall.name);
        }
      }
    }
  }
}

const UNEXPECTED_HOOK: Message = Message.new("", "Do not use setup or teardown hooks.");

export class NoHooksConfig implements Value {
  constructor(readonly allow: Pinned<Vec<string>>) {}

  static new(options: Lasting<Json[]>): NoHooksConfig {
    return new NoHooksConfig(mappedList<string, string>(objectStrings(optionsObject(options, 0), "allow").all(), item => item));
  }

  run(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
    const callee = possibleJestNode.node.callee();
    if (callee !== null) {
      const name = callee.asIdent();
      if (
        name !== null &&
        isTypeOfJestFnCall(ctx.file, possibleJestNode, [{ kind: JestFnKindTag.General, value: JestGeneralFnKind.Hook }])
      ) {
        if (!this.allow.all().some(x => name.is(x))) ctx.withReport(callee, UNEXPECTED_HOOK).drop();
      }
    }
  }
}

const REORDER_HOOKS: Message = Message.new("", "Test hooks are not in a consistent order.");

export function preferHooksInOrderRunOnce(ctx: Ctx): void {
  // The names a hook call can start with.
  const names = pinned(new Vec<Name>(64));
  for (const item of [HOOKS[0], HOOKS[1], HOOKS[2], HOOKS[3]] as const) {
    const name = findName(ctx.file, item);
    if (name === null) continue;
    names.push(name);
  }
  let holds = names.length === 0;
  if (!holds) {
    // Every call counts, because a call that isn't a hook ends a run of hooks.
    holds = !ctx.file.exprsOf(ExprTag.Ident).some(x => {
      const it = groupedExpr(ctx.file, x);
      const ident = it.asIdent();
      return ident !== null && names.all().some(other => other.eq2(ident));
    });
  }
  if (holds) return;
  const calls = mappedList<u32, Expr>(ctx.file.exprsOf(ExprTag.Call), item => groupedExpr(ctx.file, item));
  sortSliceUnstableByKey(calls.all(), (it: Expr): [u32, u32] => [it.spannedSpan().start, it.spannedSpan().end], u32AndReverseU32CmpOrd2);
  const scopes = pinned(AncestorMemo.default<Node>());
  const previousHookOrders = pinned(HashMap.default2<Node | null, [usize, Span], typeof OfMaybeAstNodeNode>(OfMaybeAstNodeNode));
  for (const node of calls.all()) {
    const callee = node.callee();
    const name = callee !== null ? firstIdentifierOfChain(callee) : null;
    const name2 = name !== null && names.all().some(other => other.eq2(name)) ? name : null;
    const parsedGeneralJestFnCall = name2 !== null ? parseGeneralJestFnCall(ctx.file, PossibleJestNode.new(node, ctx.runner)) : null;
    const hookName =
      parsedGeneralJestFnCall !== null &&
      equalsJestFnKind(parsedGeneralJestFnCall.kind, { kind: JestFnKindTag.General, value: JestGeneralFnKind.Hook })
        ? parsedGeneralJestFnCall.name
        : null;
    // Most calls aren't in a scope that has a hook.
    if (hookName === null && previousHookOrders.rows.keys.length === 0) continue;
    const scope = scopesOf(scopes, { kind: NodeKind.Expr, value: node });
    if (hookName === null) {
      const x = previousHookOrders.find(scope);
      if (x !== null) previousHookOrders.rows.removeVec(x);
      continue;
    }
    const hookOrder = positionFrom(0, 4, i => isText(hookName, RUN_ONCE_TABLE[i]));
    if (hookOrder === null) continue;
    const x = previousHookOrders.find(scope);
    if (x !== null && hookOrder < previousHookOrders.rows.values.room[x][0]) {
      const previousHookOrder = previousHookOrders.rows.values.room[x][0];
      const previousHookSpan = previousHookOrders.rows.values.room[x][1];
      const hook = hookOrder < 4 ? RUN_ONCE_TABLE[hookOrder] : "";
      const previous = previousHookOrder < 4 ? RUN_ONCE_TABLE[previousHookOrder] : "";
      const gone = pinned(
        ctx
          .withReport(node, REORDER_HOOKS)
          .data("hook", hookName)
          .data("previous_hook", previous)
          .labelsWith(labels => {
            labels.first_2(`this should be moved to before the ${debugText(previous)} hook`);
            labels.push_2(previousHookSpan, `${debugText(hook)} hook should be called before this`);
          }),
      );
      gone.drop();
    } else {
      previousHookOrders.insert(scope, [hookOrder, node.span()]);
    }
  }
}

const NO_HOOK_ON_TOP: Message = Message.new("", "Suggest having hooks before any test cases.");

export function preferHooksOnTopRunOnce(ctx: Ctx): void {
  const scopes = pinned(AncestorMemo.default<Node>());
  // The scopes that have already had a test.
  const hooksContext = pinned(HashSet.default2<Node | null, typeof OfMaybeAstNodeNode>(OfMaybeAstNodeNode));
  const runner = ctx.runner;
  const it = possibleJestNodes(ctx.file, runner);
  const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
  const [originals, calls] = bytess;
  for (const call of calls) {
    const possibleJestNode = PossibleJestNode.of(ctx.file, runner, originals, call);
    const node = possibleJestNode.node;
    const generalJestFnCall = parseGeneralJestFnCall(ctx.file, possibleJestNode);
    const jestFnKind: JestFnKind | null = generalJestFnCall !== null ? generalJestFnCall.kind : null;
    if (jestFnKind !== null && jestFnKind.kind === JestFnKindTag.General && jestFnKind.value === JestGeneralFnKind.Test) {
      hooksContext.insert(scopesOf(scopes, { kind: NodeKind.Expr, value: node }));
    } else if (jestFnKind !== null && jestFnKind.kind === JestFnKindTag.General && jestFnKind.value === JestGeneralFnKind.Hook) {
      const astNodeNode = scopesOf(scopes, { kind: NodeKind.Expr, value: node });
      if (hooksContext.has(astNodeNode)) {
        ctx.withReport(node, NO_HOOK_ON_TOP).drop();
      }
    }
  }
}

const USE_HOOK: Message = Message.new("", "Require setup and teardown code to be within a hook.");

export class RequireHookConfig implements Value {
  constructor(readonly allowedFunctionCalls: Pinned<Vec<string>>) {}

  static new(options: Lasting<Json[]>): RequireHookConfig {
    const names = pinned(objectStrings(optionsObject(options, 0), "allowedFunctionCalls"));
    return new RequireHookConfig(mappedList<string, string>(names.all(), item => item));
  }

  runOnce(ctx: Ctx): void {
    const file = ctx.file;
    this.checkBlockBody(body(file), { kind: NodeKind.File, value: file }, ctx);
    forEachCallNamedLike(file, [JestGeneralFnKind.Describe], node => {
      const call = node.asCall();
      const callback: Expr | null = call !== null ? Arguments.of(call.args(), ctx.runner).callback : null;
      if (callback !== null && !callback.isParenthesized()) {
        const fn = callback.asFn();
        const statements: List<Stmt> | null = fn !== null ? fn.bodyStatements() : null;
        if (
          statements !== null &&
          isTypeOfJestFnCall(file, PossibleJestNode.new(node, ctx.runner), [
            { kind: JestFnKindTag.General, value: JestGeneralFnKind.Describe },
          ])
        ) {
          this.checkBlockBody(statements, { kind: NodeKind.Expr, value: node }, ctx);
          return;
        }
      }
    });
  }

  /** `enclosing` is the program or the `describe` call that oxlint's rule is called with. */
  checkBlockBody(statements: List<Stmt>, enclosing: Node, ctx: Ctx): void {
    for (const stmt of statements.each(Stmt)) {
      const expr = stmt.asExpr();
      if (expr !== null) {
        const callExpr = expr.asCall();
        if (
          callExpr !== null &&
          !expr.isParenthesized() &&
          !expr.isChainRoot() &&
          !this.isAllowed(getNodeNameVec(callExpr.callee()).all(), ctx.runner)
        ) {
          ctx.withReport(expr.span(), USE_HOOK).calledWithNode(enclosing).drop();
        }
      } else {
        const declarations = stmt.asVar();
        if (declarations !== null && !stmt.isExported()) {
          const varDecl = declarations.first(VarDecl);
          if (varDecl !== null && varDecl.varKind() !== VarKind.Const) {
            const found = declarations.some(VarDecl, declaration => {
              const init = declaration.init();
              if (init === null) return false;
              return !isNullOrUndefined(init);
            });
            if (found) ctx.withReport(stmt.span(), USE_HOOK).calledWithNode(enclosing).drop();
          }
        }
      }
    }
  }

  /** `names` are the callee's names, which are matched as if joined with dots. */
  isAllowed(names: Lasting<Bytes[]>, runner: Runner): boolean {
    const first = names.length > 0 ? names[0] : NOTHING;
    const parts = split(first, letters(".")).next();
    if (
      parts !== null &&
      (isText(parts, "afterAll") ||
        isText(parts, "afterEach") ||
        isText(parts, "beforeAll") ||
        isText(parts, "beforeEach") ||
        isText(parts, "bench") ||
        isText(parts, "describe") ||
        isText(parts, "suite") ||
        isText(parts, "it") ||
        isText(parts, "test"))
    )
      return true;
    const rest = stripPrefix(first, "jest");
    if (rest !== null && (rest.length > 0 ? rest[0] === ch(".") : names.length > 1)) return true;
    const rest2 = stripPrefix(first, "vi");
    if (rest2 !== null && (rest2.length > 0 ? rest2[0] === ch(".") : names.length > 1)) return true;
    const holds =
      runner === Runner.Bun &&
      holdsFor(
        isText(first, "expectTypeOf") ||
          isText(first, "setDefaultTimeout") ||
          isText(first, "xdescribe") ||
          isText(first, "xit") ||
          isText(first, "xtest") ||
          isSomeAnd(stripPrefix(first, "expect"), rest => (rest.length > 0 ? rest[0] === ch(".") : names.length > 1)),
        it => it || isSomeAnd(stripPrefix(first, "mock"), rest => (rest.length > 0 ? rest[0] === ch(".") : names.length > 1)),
      );
    if (holds) return true;
    if (this.allowedFunctionCalls.length === 0) return false;
    const name = pinned(new Buf());
    let isFirst = true;
    for (const name2 of names) {
      if (!isFirst) name.push(ch("."));
      isFirst = false;
      name.add(name2);
    }
    return this.allowedFunctionCalls.all().some(x => isText(name.bytes(), x));
  }
}
