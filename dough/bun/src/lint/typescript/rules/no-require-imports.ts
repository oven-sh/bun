"use on demand";
"use among threads";
import { orNull } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ImportEqualsTargetKind } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow invocation of `require()`. */
export class NoRequireImports implements Value {
  constructor(
    readonly allow: Pinned<Vec<Pinned<Regex>>>,
    readonly allowAsImport: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-require-imports", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().functionCalls(["require"]).withStmts([StmtTag.ImportEquals]);
  }

  isImportPathAllowed(path: Name | null): boolean {
    return path !== null && this.allow.all().some(x => x.test(path.bytes()));
  }

  checkCall(e: Expr, cx: Pinned<Cx<NoRequireImports>>): void {
    const call = e.asCall();
    if (call === null) return;
    const callee = call.callee();
    if (!callee.isIdent("require") || callee.symbol() !== null) return;
    const path = requiredPath(call);
    // Upstream looks up `require` by name only, so a type with that name counts too.
    if (this.isImportPathAllowed(path) || nodeScope({ kind: NodeKind.Expr, value: e }).resolve("require") !== null) return;
    cx.report(e, NO_REQUIRE_IMPORTS).hint("Use import, or await import() to load it later.").drop();
  }

  checkImportEquals(statement: Stmt, cx: Pinned<Cx<NoRequireImports>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.ImportEquals) {
      const import_ = kind.value;
      const target = import_.target();
      if (target.kind === ImportEqualsTargetKind.Require) {
        const path = target.value;
        if (!this.isImportPathAllowed(path)) {
          const reference = import_.requireSpan();
          if (reference !== null) {
            // oxlint points at the declaration.
            const reportSpan = cx.base.file.language.isOxlint ? statement.spanWithoutExport() : reference;
            cx.report(reportSpan, NO_REQUIRE_IMPORTS).hint("Use import.").drop();
          }
        }
      }
    }
  }

  static new(options: Lasting<Json[]>): NoRequireImports {
    const object = optionsObject(options, 0);
    const all: Lasting<string[]> = objectStrings(object, "allow").all();
    const allow = pinned(new Vec<Pinned<Regex>>());
    for (const item of all) {
      const result: Pinned<Regex> | null = orNull(() => Regex.new(item, "u"), ThrownValidatorSyntaxError);
      if (result === null) continue;
      allow.push(result);
    }
    return new NoRequireImports(allow, objectBoolOr(object, "allowAsImport", false));
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (mentionsBit(file, REQUIRE_BIT)) on = on.functionCalls(["require"]);
    if (!this.allowAsImport) on = on.withStmts([StmtTag.ImportEquals]);
    return on.copy();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoRequireImports>>): void {
    this.checkCall(e, cx);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoRequireImports>>): void {
    this.checkImportEquals(statement, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_REQUIRE_IMPORTS: Message = Message.new("noRequireImports", "A `require()` style import is forbidden.");

/** Returns the argument of `require(..)` if it's a string or a template without substitutions. */
export function requiredPath(call: Call): Name | null {
  const args = call.args().first(Expr);
  if (args === null) return null;
  const kind = args.kind();
  if (kind.kind === ExprKindTag.String) return kind.value;
  if (kind.kind === ExprKindTag.Template) return kind.value.asStatic();
  return null;
}
