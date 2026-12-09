"use on demand";
"use among threads";
import { stripSuffixBytes } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, isSomeAnd } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { bitOf, subarray } from "dough";
import { ExprExpr as Expr, ExprKindTag, NodeKind, Prop, nodeEq } from "../../ahead.ts";
import type { Func } from "../ast/decl.ts";
import type { Call } from "../ast/expr.ts";
import type { List } from "../ast/index.ts";
import type { Node } from "../ast/walk.ts";
import { objectArray, objectHas, objectOf, objectStr, objectStrings, optionsObject } from "../options.ts";
import { isGlobalReference } from "../oxlint/ast-util.ts";
import { type File, groupedExpr } from "../runner.ts";
import { mentionsBit } from "../source.ts";
import type { AncestorMemo } from "../utils/ancestor-memo.ts";
import { isCallee, isMemberAccessOfAny } from "../utils/ast-utils.ts";
import {
  Mode,
  ReferenceKind,
  ReferenceTracker,
  TRACE_MAP_EMPTY_Unit,
  Trace,
  TraceMap,
  TraceMapAsTrace,
  type TrackedReference,
  isEsm,
} from "../utils/eslint-utils/reference-tracker.ts";
import { bitOfName } from "../../model/lint/source.ts";
import { ExprTag, FnKind, PropKind } from "../../sema/hir.ts";
import type { Json } from "../../sema/json.ts";

const BUN_BIT: u32 = bitOfName("Bun");

export class BunEachAsTrace extends Trace {
  constructor(readonly it: Gc<Ref<BunEach>>) {
    super();
  }

  info(a: ReferenceKind): u16 | null {
    return this.it.value.info(a);
  }

  isEsm(): boolean {
    return isEsm<BunEach>(this.it.value);
  }

  member(a: usize): [string, Trace] | null {
    return this.it.value.member(a);
  }

  get(a: Bytes): [string, Trace] | null {
    return this.it.value.get(a);
  }
}

/**
 * True for `(function () {})()`, `new (function () {})()` and `(function () {}).call(this)`, where the body runs
 * immediately. A generator's body doesn't.
 */
function isCalledImmediately(func: Func): boolean {
  const owner = func.owner();
  if (owner.kind !== NodeKind.Expr) return false;
  const e = owner.value;
  const parent2 = e.parent();
  if (parent2.kind !== NodeKind.Expr) return false;
  const parent = parent2.value;
  return (
    !func.isGenerator() &&
    (parent.callee()?.eq2(e) === true ||
      (parent.object()?.eq2(e) === true && isMemberAccessOfAny(parent, ["call", "apply"]) && isCallee(parent)))
  );
}

/**
 * True if `node` runs while the module is evaluated. That means it isn't inside a function that's called later, or
 * inside an instance field's initializer.
 */
export function runsWhileModuleIsEvaluated(node: Node, known: Pinned<AncestorMemo<true>>): boolean {
  const runsLater = known.find(node, (child, parent) => {
    let isLater: boolean;
    if (parent.kind === NodeKind.Func) {
      const func = parent.value;
      isLater = func.kind() !== FnKind.StaticBlock && !isCalledImmediately(func);
    } else if (parent.kind === NodeKind.Member) {
      const member = parent.value;
      isLater = !member.isStatic() && isSomeAnd(member.init(), init => nodeEq({ kind: NodeKind.Expr, value: init }, child));
    } else {
      isLater = false;
    }
    return isLater ? true : null;
  });
  return runsLater === null;
}

/** The strings in the option `key` of the first options object, or `default` if the key is missing. */
export function listOption(options: Lasting<Json[]>, key: string, default_: Lasting<string[]>): Lasting<Bytes[]> {
  const config = optionsObject(options, 0);
  const configured = pinned(objectStrings(config, key));
  const names = objectHas(config, key) ? configured.all() : default_;
  return mappedList<string, Bytes>(names, item => bytesNear(item)).all();
}

export function isListed(list: Lasting<Bytes[]>, name: Bytes): boolean {
  return list.some(x => isSame(x, name));
}

/** The static prefix of a string or a template, and true if that's the whole value. */
export function staticPrefix(e: Expr): [Bytes, boolean] | null {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.String) return [kind.value.bytes(), true];
  if (kind.kind === ExprKindTag.Template) {
    const template = kind.value;
    const cooked = template.cooked(0);
    if (cooked === null) return null;
    return [cooked.bytes(), template.getExprs().isEmpty(Expr)];
  }
  return null;
}

/** The root of a chain of calls and member accesses: the `z` in `z.object({}).strict()`. */
export function chainStart(e: Expr): Expr {
  for (;;) {
    const kind = e.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.Call:
        expr = kind.value.callee();
        break;
      case ExprKindTag.Dot:
        expr = kind.obj;
        break;
      case ExprKindTag.Index:
        expr = kind.obj;
        break;
      case ExprKindTag.NonNull:
        expr = kind.value;
        break;
      default:
        return e;
    }
    e = expr;
  }
}

/** `{ [CALL]: true }` */
export const CALLED: TraceMap = TRACE_MAP_EMPTY_Unit.withCall(true);

/** A trace map that maps each of `names` to `then`. */
export class BunEach implements Value {
  constructor(
    readonly names: Lasting<string[]>,
    readonly then: Trace,
  ) {}

  info(given: ReferenceKind): u16 | null {
    return null;
  }

  member(index: usize): [string, Trace] | null {
    "use inline";
    if (index >= this.names.length) return null;
    return [this.names[index], this.then];
  }

  get(name: Bytes): [string, Trace] | null {
    const result = this.names.find(item => isText(name, item)) ?? null;
    return result !== null ? [result, this.then] : null;
  }
}

/**
 * The calls that match the trace map `modules`, whether the module is imported or required. Each comes with the last
 * name on its path.
 */
export function moduleCalls(file: File, modules: Trace): Vec<[Expr, string]> {
  const tracker = ReferenceTracker.new(file).withMode(Mode.Legacy);
  const all = tracker.iterateEsmReferences(modules).all();
  const iterateCjsReferences = tracker.iterateCjsReferences(modules).all();
  const vec = pinned(new Vec<[Expr, string]>());
  for (const item of all) {
    if (item.kind !== ReferenceKind.Call) continue;
    const f = (it: Pinned<TrackedReference>): [Expr, string] | null => {
      const expr = it.expr();
      if (expr === null) return null;
      if (it.path.length === 0) return null;
      return [expr, it.path.room[it.path.length - 1]];
    };
    const expr = f(item);
    if (expr === null) continue;
    vec.push(expr);
  }
  for (const iterateCjsReference of iterateCjsReferences) {
    if (iterateCjsReference.kind !== ReferenceKind.Call) continue;
    const f = (it: Pinned<TrackedReference>): [Expr, string] | null => {
      const expr = it.expr();
      if (expr === null) return null;
      if (it.path.length === 0) return null;
      return [expr, it.path.room[it.path.length - 1]];
    };
    const expr = f(iterateCjsReference);
    if (expr === null) continue;
    vec.push(expr);
  }
  return vec.moved();
}

/** The `Bun.name()` calls where `name` is one of `names`, each with that name. */
export function bunCalls(file: File, names: Lasting<string[]>): Vec<[Expr, string]> {
  if (!mentionsBit(file, BUN_BIT)) return new Vec<[Expr, string]>();
  const all = file.exprsOf(ExprTag.Call);
  const vec = pinned(new Vec<[Expr, string]>());
  for (const item of all) {
    const f = (e: Expr): [Expr, string] | null => {
      const f2 = (e: Expr): string | null => {
        const callee = e.callee();
        if (callee === null) return null;
        const kind = callee.kind();
        if (kind.kind === ExprKindTag.Dot) {
          const { obj, name } = kind;
          if (obj.isIdent("Bun") && isGlobalReference(obj)) return names.find(item => name.name.is(item)) ?? null;
        }
        return null;
      };
      const f22 = f2(e);
      if (f22 === null) return null;
      return [e, f22];
    };
    const expr = f(groupedExpr(file, item));
    if (expr === null) continue;
    vec.push(expr);
  }
  return vec.moved();
}

/** How a process is started. */
export const enum Starter {
  /** `exec()`, `execSync()`: a shell reads the command. */
  Shell,
  /** `spawn()`, `spawnSync()`, `execFile()`, `execFileSync()`: the command is a file. */
  File,
  /** `Bun.spawn()`, `Bun.spawnSync()`: the command and its arguments are one array, which can be in the options. */
  Bun,
}

const CHILD_PROCESS: BunEach = new BunEach(
  ["node:child_process", "child_process"],
  new BunEachAsTrace(
    boxed(
      new BunEach(["exec", "execSync", "spawn", "spawnSync", "execFile", "execFileSync"], new TraceMapAsTrace(boxed<TraceMap>(CALLED))),
    ),
  ),
);

/** A cheap check that's false if `launches` can't find anything. */
export function canLaunch(file: File): boolean {
  return mentionsBit(file, BUN_BIT) || CHILD_PROCESS.names.some(x => mentionsBit(file, bitOfName(x)));
}

/** The calls that start a process: those of `node:child_process`, `Bun.spawn()` and `Bun.spawnSync()`. */
export function launches(file: File): Vec<[Call, Starter]> {
  const all = CHILD_PROCESS.names;
  const nodeCalls = all.some(x => mentionsBit(file, bitOfName(x)))
    ? pinned(moduleCalls(file, new BunEachAsTrace(boxed(CHILD_PROCESS))))
    : pinned(new Vec<[Expr, string]>());
  const exprs = nodeCalls.all();
  const calls = bunCalls(file, ["spawn", "spawnSync"]).all();
  const vec = pinned(new Vec<[Call, Starter]>());
  for (const [e, name] of exprs) {
    const f = ([e, starter]: [Expr, Starter]): [Call, Starter] | null => {
      const call = e.asCall();
      if (call === null) return null;
      return [call, starter];
    };
    const call = f(name === "exec" || name === "execSync" ? [e, Starter.Shell] : [e, Starter.File]);
    if (call === null) continue;
    vec.push(call);
  }
  for (const call of calls) {
    const f = ([e, starter]: [Expr, Starter]): [Call, Starter] | null => {
      const call = e.asCall();
      if (call === null) return null;
      return [call, starter];
    };
    const f2 = f([call[0], Starter.Bun]);
    if (f2 === null) continue;
    vec.push(f2);
  }
  return vec.moved();
}

/** The options that a process is started with. */
export const enum LaunchOptionsKind {
  None,
  /** An object literal in which nothing is spread. */
  Literal,
  /** The options can't be determined from the call. */
  Unknown,
}
export type LaunchOptions =
  | { readonly kind: LaunchOptionsKind.None }
  | { readonly kind: LaunchOptionsKind.Literal; readonly value: List<Prop> }
  | { readonly kind: LaunchOptionsKind.Unknown };

export function launchOptionsOf(call: Call, starter: Starter): LaunchOptions {
  // After the command, an argument list can come before the options and a callback after them.
  const args = call.args().first(Expr);
  const isList = args !== null && args.tag() === ExprTag.Array;
  const startsWithOptions = starter === Starter.Bun && !isList;
  let count = 0;
  for (const argument of call.args().each(Expr)) {
    if (!(count++ >= bitOf(!startsWithOptions))) continue;
    const kind = argument.kind();
    if (!(kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Fn)) {
      if (kind.kind === ExprKindTag.Object) {
        const properties = kind.value;
        if (properties.every(Prop, property => property.kind() !== PropKind.Spread)) {
          return { kind: LaunchOptionsKind.Literal, value: properties };
        }
      }
      return { kind: LaunchOptionsKind.Unknown };
    }
  }
  return { kind: LaunchOptionsKind.None };
}

function launchOptionsProperty(self: LaunchOptions, name: string): Prop | null {
  if (self.kind === LaunchOptionsKind.Literal) {
    const properties = self.value;
    return properties.find(Prop, it => it.key()?.is(name) === true);
  }
  return null;
}

export function launchOptionsHas(self: LaunchOptions, name: string): boolean {
  return launchOptionsProperty(self, name) !== null;
}

/** The value of the option `name`. */
export function launchOptionsGet(self: LaunchOptions, name: string): Expr | null {
  const prop = launchOptionsProperty(self, name);
  if (prop === null) return null;
  return prop.value();
}

/** True if the process inherits one of its parent's streams. */
export function launchOptionsInheritsAStream(self: LaunchOptions): boolean {
  const all: Lasting<string[]> = ["stdio", "stdin", "stdout", "stderr"];
  let left = all;
  let found: boolean = false;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const value = launchOptionsGet(self, left2[0]);
    if (value === null) continue;
    const kind = value.kind();
    if (
      kind.kind === ExprKindTag.Array
        ? kind.value.some(Expr, expr => expr.asString()?.is("inherit") === true)
        : value.asString()?.is("inherit") === true
    ) {
      found = true;
      break;
    }
  }
  return found;
}

/** The option `key` of the first options object: `[{ "module": "m", "names": ["a"] }]`. */
export function exportsOption(options: Lasting<Json[]>, key: string): Lasting<[string, Lasting<string[]>][]> {
  const all = objectArray(optionsObject(options, 0), key);
  const vec = pinned(new Vec<[string, Lasting<string[]>]>());
  for (const item of all) {
    const f = (it: Json): [string, Lasting<string[]>] | null => {
      const entry = objectOf(it);
      const entryStrings = objectStrings(entry, "names").all();
      const entryStr = objectStr(entry, "module");
      if (entryStr === null) return null;
      return [entryStr, mappedList<string, string>(entryStrings, item => item).all()];
    };
    const f2 = f(item);
    if (f2 === null) continue;
    vec.push(f2);
  }
  return vec.all();
}

/** Calls `each` with every call that matches `then` on one of `exports`, in the form `moduleCalls` returns. */
export function forEachExportCall(
  file: File,
  exports: Lasting<[string, Lasting<string[]>][]>,
  then: TraceMap,
  each: (a: Expr, b: string) => void,
): void {
  for (const export2 of exports) {
    if (!mentionsBit(file, bitOfName(export2[0]))) continue;
    const [module, names] = export2;
    const members = mappedList<string, [string, TraceMap]>(names, item => [item, then]);
    const exported = members.length === 0 ? then : TraceMap.new(members.all());
    const modules: [[string, TraceMap]] = [[module, exported]];
    const calls = moduleCalls(file, new TraceMapAsTrace(boxed(TraceMap.new([modules[0]])))).all();
    for (const [e, name] of calls) each(e, name);
  }
}

/**
 * True if `path` ends with `end`, and `end` starts at a path component: `src/a.ts` ends with `a.ts` but not with
 * `.ts`.
 */
export function isEndOfPath(path: Bytes, end: Bytes): boolean {
  "use inline";
  const before = stripSuffixBytes(path, end);
  return (
    before !== null &&
    (before.length === 0 || (before.length > 0 && (before[before.length - 1] === 47 || before[before.length - 1] === 92)))
  );
}
