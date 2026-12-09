"use on demand";
"use among threads";
import { startsWithText } from "../../../../rust/bytes.ts";
import { popcount32 } from "../../../../rust/integers.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Stmt, StmtTag, VarDecl } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsBool, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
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
    return Meta.eslint("no-mixed-requires", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Var]);
  }

  /** ESLint's `getDeclarationType`. */
  declarationType(init: Expr | null): u8 {
    if (init === null) return DECL_UNINITIALIZED;
    let init2 = init;
    for (;;) {
      // ESLint has a `ChainExpression` here.
      if (init2.isChainRoot()) return DECL_OTHER;
      const kind = init2.kind();
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        const callKind = call.callee().kind();
        if (callKind.kind === ExprKindTag.Ident) {
          const name = callKind.value;
          if (name.is("require")) return DECL_REQUIRE;
        }
        if (callKind.kind === ExprKindTag.Call && this.allowCall) init2 = call.callee();
        else return DECL_OTHER;
      } else if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
        init2 = kind.obj;
      } else {
        return DECL_OTHER;
      }
    }
  }

  static new(options: Lasting<Json[]>): NoMixedRequires {
    "use inline";
    const object = optionsObject(options, 0);
    return new NoMixedRequires(
      optionsBool(options, 0) ?? objectBoolOr(object, "grouping", false),
      objectBoolOr(object, "allowCall", false),
    );
  }

  start(file: File): true | null {
    return mentionsBit(file, REQUIRE_BIT) || null;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoMixedRequires>>): void {
    // A single declaration can't be mixed with anything.
    const declarations = stmt.asVar();
    if (!(declarations !== null && declarations.getLen(VarDecl) > 1)) return;
    let contains: u8 = 0;
    for (const declaration of declarations.each(VarDecl)) {
      const more = this.declarationType(declaration.init());
      contains |= more;
    }
    if ((contains & DECL_REQUIRE) === 0) return;
    if (contains !== DECL_REQUIRE) {
      cx.report(stmt.spanWithoutExport(), NO_MIX_REQUIRE).drop();
      return;
    }
    if (!this.grouping) return;
    let found: u8 = 0;
    for (const varDecl of declarations.each(VarDecl)) {
      const init = varDecl.init();
      if (init === null) continue;
      const more = inferModuleType(init);
      found |= more;
    }
    if (popcount32(found) > 1) cx.report(stmt.spanWithoutExport(), NO_MIX_CORE_MODULE_FILE_COMPUTED).drop();
  }
}

const NO_MIX_REQUIRE: Message = Message.new("noMixRequire", "Do not mix 'require' and other declarations.");

const NO_MIX_CORE_MODULE_FILE_COMPUTED: Message = Message.new(
  "noMixCoreModuleFileComputed",
  "Do not mix core, module, file and computed requires.",
);

const BUILTIN_MODULES: Lasting<string[]> = [
  "assert",
  "buffer",
  "child_process",
  "cluster",
  "crypto",
  "dgram",
  "dns",
  "domain",
  "events",
  "fs",
  "http",
  "https",
  "net",
  "os",
  "path",
  "punycode",
  "querystring",
  "readline",
  "repl",
  "smalloc",
  "stream",
  "string_decoder",
  "tls",
  "tty",
  "url",
  "util",
  "v8",
  "vm",
  "zlib",
];

const DECL_REQUIRE: u8 = 1 << 0;
const DECL_UNINITIALIZED: u8 = 1 << 1;
const DECL_OTHER: u8 = 1 << 2;
const REQ_CORE: u8 = 1 << 0;
const REQ_FILE: u8 = 1 << 1;
const REQ_MODULE: u8 = 1 << 2;
const REQ_COMPUTED: u8 = 1 << 3;

/** ESLint's `inferModuleType`. `init` is a `DECL_REQUIRE` initializer. */
function inferModuleType(init: Expr): u8 {
  for (;;) {
    const kind = init.kind();
    if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) break;
    init = kind.obj;
  }
  const call = init.asCall();
  const expr = call !== null ? call.args().first(Expr) : null;
  const exprKind = expr !== null ? expr.kind() : null;
  if (!(exprKind !== null && exprKind.kind === ExprKindTag.String)) return REQ_COMPUTED;
  const value = exprKind.value;
  if (value.isAny(BUILTIN_MODULES)) return REQ_CORE;
  const path = value.bytes();
  if (startsWithText(path, "/") || startsWithText(path, "./") || startsWithText(path, "../")) return REQ_FILE;
  return REQ_MODULE;
}
