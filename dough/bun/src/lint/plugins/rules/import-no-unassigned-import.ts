"use on demand";
"use among threads";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ImportSpec } from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { modules as modulesModules } from "../../modules.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { isRequireCall } from "../../oxlint/import.ts";
import { globMatch } from "../../oxlint/text.ts";
import { dirname, portable, resolve } from "../../paths.ts";
import { GlobsFromCwd } from "../import-minimatch.ts";
import { staticRequire } from "../module-visitor.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid unassigned imports. */
export class NoUnassignedImport implements Value {
  constructor(
    /** `allow` as written, which is what oxlint matches. */
    readonly globs: Pinned<Vec<Bytes>>,
    readonly allow: Pinned<GlobsFromCwd>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-unassigned-import", Kind.Suggestion).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]).withExprs([ExprTag.Call]);
  }

  static new(options: Lasting<Json[]>): NoUnassignedImport {
    const allow = pinned(objectStrings(optionsObject(options, 0), "allow"));
    return new NoUnassignedImport(
      mappedList<string, Bytes>(allow.all(), item => bytesNear(item)),
      GlobsFromCwd.new(allow.all()),
    );
  }

  narrow(file: File): On {
    const on = pinned(On.new().withStmts([StmtTag.Import]));
    if (!mentionsBit(file, REQUIRE_BIT)) return on.copy();
    return on.withExprs([ExprTag.Call]);
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoUnassignedImport>>): void {
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Import) {
      const import_ = kind.value;
      if (
        import_.default() === null &&
        import_.namespace() === null &&
        import_.named().isEmpty(ImportSpec) &&
        !(import_.hasNamedImports() && cx.base.file.language.isOxlint) &&
        !this.isAllow(import_.spec().bytes(), cx.base.file)
      ) {
        // oxlint treats `import {} from "a"` as assigned.
        cx.report(stmt, IMPORT).drop();
      }
    }
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUnassignedImport>>): void {
    const call = e.asCall();
    if (call === null) return;
    if (e.isChainRoot()) return;
    const parent = e.parent();
    if (!(parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr)) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint's AST keeps parentheses as nodes, and it has its own message.
    let argument: Expr | null;
    let message: Message;
    if (isOxlint) {
      const args = call.args().first(Expr);
      argument = args !== null && isRequireCall(call) && !e.isParenthesized() ? args : null;
      message = REQUIRE;
    } else {
      argument = staticRequire(call);
      message = IMPORT;
    }
    const source = argument !== null ? argument.asString() : null;
    if (source !== null && !this.isAllow(source.bytes(), cx.base.file)) cx.report(e, message).drop();
  }

  /** upstream's `testIsAllow` */
  isAllow(source: Bytes, file: File): boolean {
    if (this.globs.length === 0) return false;
    // oxlint matches the specifier as written.
    if (file.language.isOxlint) return this.globs.all().some(x => globMatch(x, source));
    const modules = modulesModules(file);
    if (modules === null) return false;
    const cwd = modules.cwd();
    if (!(source.length > 0 && (source[0] === 46 || source[0] === 47))) return this.allow.matches(cwd, source);
    const filename = pinned(portable(file.path, file.path));
    const directory = pinned(resolve(cwd, dirname(filename.bytes())));
    return this.allow.matches(cwd, resolve(directory.bytes(), source).bytes());
  }

  start(given: File): true | null {
    return true;
  }
}

const IMPORT: Message = Message.new("", "Imported module should be assigned");
const REQUIRE: Message = Message.new("", "A `require()` style import is forbidden.");
