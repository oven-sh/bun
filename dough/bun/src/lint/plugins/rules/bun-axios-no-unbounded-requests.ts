"use on demand";
"use among threads";
import { numberIsInfinite } from "../../../../rust/formatting.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { isGlobalReference } from "../../oxlint/ast-util.ts";
import { CALLED, exportsOption, forEachExportCall, moduleCalls } from "../bun.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { TraceMap, TraceMapAsTrace } from "../../utils/eslint-utils/reference-tracker.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const DEFAULTS_BIT: u32 = bitOfName("defaults");
const AXIOS_BIT: u32 = bitOfName("axios");

/**
 * Require an axios request to have a `timeout` or a `signal`.
 *
 * See `timeout` ("default is `0` (no timeout)"), `signal` and `cancelToken` in "Request Config", and "Request method
 * aliases" and "Config Defaults", in the axios documentation.
 */
export class AxiosNoUnboundedRequests implements Value {
  constructor(
    /** Other exports that take the same arguments as `axios`. */
    readonly clients: Lasting<[string, Lasting<string[]>][]>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "axios-no-unbounded-requests", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): AxiosNoUnboundedRequests {
    return new AxiosNoUnboundedRequests(exportsOption(options, "clients"));
  }

  start(file: File): true | null {
    "use inline";
    return mentionsBit(file, AXIOS_BIT) || this.clients.length !== 0 || null;
  }

  finish(cx: Pinned<Cx<AxiosNoUnboundedRequests>>): void {
    const file = cx.base.file;
    if (mentionsBit(file, DEFAULTS_BIT) && file.exprsOf(ExprTag.Assign).some(x => setsDefaultTimeout(groupedExpr(file, x)))) return;
    if (mentionsBit(file, AXIOS_BIT)) {
      const all = moduleCalls(file, new TraceMapAsTrace(boxed(MODULES))).all();
      for (const [e, method] of all) checkRequest(e, method, cx);
    }
    forEachExportCall(file, this.clients, AXIOS, (e, method) => {
      checkRequest(e, method, cx);
    });
  }
}

const NO_TIMEOUT: Message = Message.new("noTimeout", "This axios request has no time limit. Set `timeout` or pass a `signal`.");
const NO_LIMIT: Message = Message.new("noLimit", "`timeout: {{value}}` means no time limit.");

/** `axios()`, and its methods that take a config. */
const AXIOS: TraceMap = TraceMap.new([
  ["create", CALLED],
  ["delete", CALLED],
  ["get", CALLED],
  ["head", CALLED],
  ["options", CALLED],
  ["patch", CALLED],
  ["patchForm", CALLED],
  ["post", CALLED],
  ["postForm", CALLED],
  ["put", CALLED],
  ["putForm", CALLED],
  ["request", CALLED],
]).withCall(true);

const MODULES: TraceMap = TraceMap.new([["axios", AXIOS]]);

/** The index of the config in `arguments`, if it can be determined. */
function configIndex(method: string, arguments_: List<Expr>): usize | null {
  if (method === "create" || method === "request") return 0;
  if (method === "delete" || method === "get" || method === "head" || method === "options") return 1;
  if (
    method === "patch" ||
    method === "patchForm" ||
    method === "post" ||
    method === "postForm" ||
    method === "put" ||
    method === "putForm"
  )
    return 2;
  // `axios(configuration)`, `axios(url, configuration)`
  const expr = arguments_.first(Expr);
  if (expr === null) return null;
  const tag = expr.tag();
  if (tag === ExprTag.Object) return 0;
  if (tag === ExprTag.String || tag === ExprTag.Template) return 1;
  return arguments_.getLen(Expr) > 1 ? 1 : null;
}

function setsNoLimit(timeout: Expr): boolean {
  const kind = timeout.kind();
  if (kind.kind === ExprKindTag.Number) {
    const value = kind.value;
    return value <= 0 || numberIsInfinite(+value);
  }
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    return name.is("Infinity") && isGlobalReference(timeout);
  }
  return false;
}

/** `axios.defaults.timeout = 1000`, on `axios` or on an instance. */
function setsDefaultTimeout(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind !== ExprKindTag.Assign) return false;
  const kind2 = kind.target.kind();
  if (kind2.kind === ExprKindTag.Dot) {
    const obj = kind2.obj;
    if (kind2.name.name.is("timeout")) {
      const kind = obj.kind();
      if (kind.kind === ExprKindTag.Dot && kind.name.name.is("defaults")) return true;
    }
  }
  return false;
}

function checkRequest(e: Expr, method: string, cx: Pinned<Cx<AxiosNoUnboundedRequests>>): void {
  const call = e.asCall();
  if (call === null) return;
  const arguments_ = call.args();
  if (arguments_.some(Expr, expr => expr.tag() === ExprTag.Spread)) return;
  const position = configIndex(method, arguments_);
  if (position === null) return;
  const expr = arguments_.get(position, Expr);
  const exprKind = expr !== null ? expr.skipTypeWrappers().kind() : null;
  if (exprKind === null) {
    cx.report(call.callee(), NO_TIMEOUT).drop();
    return;
  }
  if (!(exprKind !== null && exprKind.kind === ExprKindTag.Object)) {
    // The config isn't an object literal, so its properties are unknown.
    return;
  }
  const properties = exprKind.value;
  if (properties.some(Prop, property => property.kind() === PropKind.Spread)) return;
  const name = "signal";
  if (properties.find(Prop, it => it.key()?.is(name) === true) !== null) return;
  const name2 = "cancelToken";
  if (properties.find(Prop, it => it.key()?.is(name2) === true) !== null) return;
  const name3 = "timeout";
  const result = properties.find(Prop, it => it.key()?.is(name3) === true);
  const timeout = result !== null ? result.value() : undefined;
  if (timeout === undefined) {
    cx.report(call.callee(), NO_TIMEOUT).drop();
    return;
  }
  if (timeout !== undefined && timeout !== null && setsNoLimit(timeout)) cx.report(timeout, NO_LIMIT).data("value", timeout.text()).drop();
}
