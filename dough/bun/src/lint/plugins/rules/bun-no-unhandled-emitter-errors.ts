"use on demand";
"use among threads";
import { Ref } from "../../../../rust/core.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { mappedList } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { OfUsize } from "../../../common/manuals.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { staticString } from "../../oxlint/ast-util.ts";
import { CALLED, exportsOption, forEachExportCall, moduleCalls } from "../bun.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, type SemanticSymbol, declarationParent, newDeclaration, referenceList, variables } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { TraceMap, TraceMapAsTrace } from "../../utils/eslint-utils/reference-tracker.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** The methods that add a listener. They return the emitter. */
const LISTEN: [string, string, string, string, string] = ["addListener", "on", "once", "prependListener", "prependOnceListener"];

const IS_HANDLED_OR_ESCAPES_TABLE: Lasting<string[]> = [LISTEN[0], LISTEN[1], LISTEN[2], LISTEN[3], LISTEN[4]];

/**
 * Require an `error` listener on an event emitter that a Node.js function returns.
 *
 * Without one the error is thrown. See "Error events" in the `node:events` documentation. The defaults are the Node.js
 * functions that start working as soon as they're called and return an object with a documented `'error'` event.
 */
export class NoUnhandledEmitterErrors implements Value {
  constructor(readonly factories: Lasting<[string, Lasting<string[]>][]>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-unhandled-emitter-errors", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoUnhandledEmitterErrors {
    return new NoUnhandledEmitterErrors(exportsOption(options, "factories"));
  }

  start(file: File): true | null {
    return this.factories.length !== 0 || NODE.members.some(x => mentionsBit(file, bitOfName(x[0]))) ? true : null;
  }

  finish(cx: Pinned<Cx<NoUnhandledEmitterErrors>>): void {
    const file = cx.base.file;
    const known: Gc<Ref<Pinned<HashMap<usize, boolean, typeof OfUsize>>>> = new Ref<Pinned<HashMap<usize, boolean, typeof OfUsize>>>(
      HashMap.default2(OfUsize),
    );
    const check_ = (e: Expr, name: string): void => {
      const callee = e.callee();
      if (callee !== null && !isHandledOrEscapes(e, known.value)) {
        cx.report(callee, NO_LISTENER).data("name", name).drop();
        return;
      }
    };
    if (NODE.members.some(x => mentionsBit(file, bitOfName(x[0])))) {
      const calls = moduleCalls(file, new TraceMapAsTrace(boxed(NODE))).all();
      for (const [e, name] of calls) check_(e, name);
    }
    forEachExportCall(file, this.factories, CALLED, check_);
  }
}

const NO_LISTENER: Message = Message.new(
  "noListener",
  "`{{name}}()` emits `error` when it fails, which crashes the process if nothing listens. Add an `error` listener.",
);

const FORK: TraceMap = TraceMap.new([["fork", CALLED]]);

const PROCESS: TraceMap = TraceMap.new([
  ["fork", CALLED],
  ["spawn", CALLED],
]);

const FILE: TraceMap = TraceMap.new([
  ["createReadStream", CALLED],
  ["createWriteStream", CALLED],
  ["watch", CALLED],
]);

const REQUEST: TraceMap = TraceMap.new([
  ["get", CALLED],
  ["request", CALLED],
]);

const CONNECT: TraceMap = TraceMap.new([["connect", CALLED]]);

const SOCKET: TraceMap = TraceMap.new([
  ["connect", CALLED],
  ["createConnection", CALLED],
]);

const NODE: TraceMap = TraceMap.new([
  ["child_process", PROCESS],
  ["cluster", FORK],
  ["fs", FILE],
  ["http", REQUEST],
  ["http2", CONNECT],
  ["https", REQUEST],
  ["net", SOCKET],
  ["tls", CONNECT],
  ["node:child_process", PROCESS],
  ["node:cluster", FORK],
  ["node:fs", FILE],
  ["node:http", REQUEST],
  ["node:http2", CONNECT],
  ["node:https", REQUEST],
  ["node:net", SOCKET],
  ["node:tls", CONNECT],
]);

/** For `receiver.name(..)`, returns the name, the call, and the whole call expression. */
function methodCall(receiver: Expr): [Name, Call, Expr] | null {
  const member = nodeAsExpr(receiver.parent());
  if (member === null) return null;
  const whole = nodeAsExpr(member.parent());
  if (whole === null) return null;
  const kind = member.kind();
  const call = whole.asCall();
  if (kind.kind === ExprKindTag.Dot && call !== null) {
    const { obj, name } = kind;
    if (obj.eq2(receiver) && call.callee().eq2(member)) return [name.name, call, whole];
  }
  return null;
}

function hasListener(variable: SemanticSymbol): boolean {
  // A reference that isn't an expression, as in `export { a }`, can't be followed.
  const all = referenceList(variable.file).ofVariable(variable.index);
  const list = referenceList(variable.file).all.all();
  let left = mappedList<u32, Reference>(all, item => new Reference(variable.file, list[item])).all();
  const file = variable.file;
  const variable2 = variable.variable();
  const decls: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  const found = decls.some(item => {
    const it = newDeclaration(file, item);
    const node = declarationParent(it);
    return node !== null && node.kind === NodeKind.Stmt && node.value.isExported();
  });
  if (found) return true;
  let holds: boolean = false;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (item.isInit()) continue;
    const it = item.expr();
    if (it === null || isHandledOrEscapes(it, null)) {
      holds = true;
      break;
    }
  }
  return holds;
}

/**
 * True if the emitter `e` gets an `error` listener, or escapes to where we can't tell. `known` is passed if `e` isn't
 * itself a reference to a variable. In that case, a variable that `e` is assigned to is checked too.
 */
function isHandledOrEscapes(e: Expr, known: Pinned<HashMap<usize, boolean, typeof OfUsize>> | null): boolean {
  let isEmitter: boolean = true;
  for (;;) {
    const parent = e.parent();
    if (parent.kind === NodeKind.Expr) {
      const wrapper = parent.value;
      const tag = wrapper.tag();
      if (tag === ExprTag.As || tag === ExprTag.Satisfies || tag === ExprTag.NonNull) {
        e = wrapper;
        continue;
      }
    }
    const methodCall2 = methodCall(e);
    if (methodCall2 === null) break;
    const [name, call, whole] = methodCall2;
    const listens = name.isAny(IS_HANDLED_OR_ESCAPES_TABLE);
    if (listens) {
      const args = call.args().first(Expr);
      const name = args !== null ? staticString(args) : null;
      if (name !== null && name.is("error")) return true;
    }
    // `pipe` returns the destination stream, not the emitter.
    if (name.is("pipe")) return false;
    isEmitter &&= listens;
    e = whole;
  }
  const parent = e.parent();
  switch (parent.kind) {
    case NodeKind.Stmt: {
      const statement = parent.value;
      return statement.tag() !== StmtTag.Expr;
    }
    case NodeKind.VarDecl: {
      const declaration = parent.value;
      // A destructured property isn't the emitter.
      const it = declaration.pat().symbol();
      if (it === null) return false;
      const variable = it as SemanticSymbol | null;
      if (variable !== null && known !== null && isEmitter) {
        return known.getOrInsertWith(variable.index, () => hasListener(variable));
      }
      return true;
    }
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) return !kind.obj.eq2(e);
      if (kind.kind === ExprKindTag.Assign) {
        const target = kind.target;
        if (!kind.value.eq2(e)) return false;
        const variable = target.symbol();
        if (variable !== null && known !== null && isEmitter) {
          return known.getOrInsertWith(variable.index, () => hasListener(variable));
        }
        return true;
      }
      return true;
    }
    default:
      return true;
  }
}
