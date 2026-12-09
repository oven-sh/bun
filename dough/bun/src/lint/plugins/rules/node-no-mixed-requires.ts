"use on demand";
"use among threads";
import { orderOfTextAndBytes } from "../../../../rust/buf.ts";
import { startsWithText } from "../../../../rust/bytes.ts";
import { ThrownUsize, with4 } from "../../../../rust/lists.ts";
import { searchBy } from "../../../../rust/vec.ts";
import { Expr } from "../../ast/expr.ts";
import { type Stmt, StmtTag, VarDecl } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { objectBool, objectBoolOr, optionsBool, optionsObject } from "../../options.ts";
import { asCallExpression, isSpecificId } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `require` calls to be mixed with regular variable declarations. */
export class NoMixedRequires implements Value {
  constructor(
    readonly grouping: boolean,
    readonly allowCall: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Node, "no-mixed-requires", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Var]);
  }

  static new(options: Lasting<Json[]>): NoMixedRequires {
    const object = optionsObject(options, 0);
    return new NoMixedRequires(
      optionsBool(options, 0) ?? objectBool(object, "grouping") ?? false,
      objectBoolOr(object, "allowCall", false),
    );
  }

  start(file: File): true | null {
    return mentionsBit(file, REQUIRE_BIT) || null;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoMixedRequires>>): void {
    const declarations = stmt.asVar();
    if (declarations === null) return;
    if (declarations.getLen(VarDecl) < 2) return;
    // `hasRequire`, `hasOther`: there's a `require`, and something else. `found`: the kinds of modules that are
    // required.
    let hasRequire: boolean = false;
    let hasOther: boolean = false;
    let found: [boolean, boolean, boolean, boolean] = [false, false, false, false];
    for (const declaration of declarations.each(VarDecl)) {
      const init = declaration.init();
      if (init !== null && this.isRequireDeclaration(init)) {
        hasRequire = true;
        const at = inferModuleType(init);
        found = with4(found, at, true);
      } else {
        hasOther = true;
      }
    }
    if (hasRequire && hasOther) {
      cx.report(stmt.spanWithoutExport(), NO_MIX_REQUIRE).drop();
      return;
    }
    if (this.grouping) {
      const all: Lasting<boolean[]> = [found[0], found[1], found[2], found[3]];
      let count = 0;
      for (const item of all) {
        if (!item) continue;
        count++;
      }
      if (count > 1) cx.report(stmt.spanWithoutExport(), NO_MIX_CORE_MODULE_FILE_COMPUTED).drop();
    }
  }

  /**
   * `get_declaration_type(init) == DeclarationType::Require`: `require("a")`, `require("a").b.c`, and with `allowCall`
   * `require("a")(b)(c).d`.
   */
  isRequireDeclaration(init: Expr): boolean {
    let at = init;
    for (;;) {
      const object = objectOfMemberExpression(at);
      if (object !== null) {
        at = object;
        continue;
      }
      const call = asCallExpression(at);
      if (call === null) return false;
      if (isSpecificId(call.callee(), "require")) return true;
      if (!this.allowCall || asCallExpression(call.callee()) === null) return false;
      at = call.callee();
    }
  }
}

const NO_MIX_REQUIRE: Message = Message.new("", "Do not mix 'require' and other declarations.");
const NO_MIX_CORE_MODULE_FILE_COMPUTED: Message = Message.new("", "Do not mix core, module, file and computed requires.");

/** `require("module").builtinModules` in Node.js 13.8. Sorted. */
const BUILTIN_MODULES: Lasting<string[]> = [
  "_http_agent",
  "_http_client",
  "_http_common",
  "_http_incoming",
  "_http_outgoing",
  "_http_server",
  "_stream_duplex",
  "_stream_passthrough",
  "_stream_readable",
  "_stream_transform",
  "_stream_wrap",
  "_stream_writable",
  "_tls_common",
  "_tls_wrap",
  "assert",
  "async_hooks",
  "buffer",
  "child_process",
  "cluster",
  "console",
  "constants",
  "crypto",
  "dgram",
  "dns",
  "domain",
  "events",
  "fs",
  "http",
  "http2",
  "https",
  "inspector",
  "module",
  "net",
  "os",
  "path",
  "perf_hooks",
  "process",
  "punycode",
  "querystring",
  "readline",
  "repl",
  "stream",
  "string_decoder",
  "sys",
  "timers",
  "tls",
  "trace_events",
  "tty",
  "url",
  "util",
  "v8",
  "vm",
  "worker_threads",
  "zlib",
];

const enum ModuleType {
  Core,
  File,
  Module,
  Computed,
}

/**
 * `Expression.asMemberExpression`: the object of a `Dot` or `Index` that's neither parenthesized nor an optional
 * chain.
 */
function objectOfMemberExpression(e: Expr): Expr | null {
  "use inline";
  const object2 = e.object();
  return object2 !== null && !e.isParenthesized() && !e.isChainRoot() ? object2 : null;
}

function inferModuleType(init: Expr): ModuleType {
  let at = init;
  for (;;) {
    const object = objectOfMemberExpression(at);
    if (object === null) break;
    at = object;
  }
  const call = asCallExpression(at);
  if (call === null) return ModuleType.Module;
  const args = call.args().first(Expr);
  const expr = args !== null && !args.isParenthesized() ? args : null;
  const name = expr !== null ? expr.asString() : null;
  const value = name !== null ? name.bytes() : null;
  if (value === null) return ModuleType.Computed;
  if (!(searchBy(BUILTIN_MODULES, it => orderOfTextAndBytes(it, value)) instanceof ThrownUsize)) return ModuleType.Core;
  if (startsWithText(value, "./") || startsWithText(value, "../") || startsWithText(value, "/")) return ModuleType.File;
  return ModuleType.Module;
}
