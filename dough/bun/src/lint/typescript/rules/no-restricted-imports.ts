"use on demand";
"use among threads";
import { type Bytes, bytesNear, isSame } from "../../../../rust/bytes.ts";
import { caught, isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import {
  Dialect,
  Restrictions,
  SideEffectImports,
  ignoreRules,
  importSource,
  isTypeOnly,
  restrictedPaths,
  restrictedPatterns,
} from "../../eslint/rules/no-restricted-imports.ts";
import type { IgnoreRules } from "../../ignore.ts";
import { objectBoolOr, objectHas, objectOf, objectStr, objectStrings } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ON_TABLE_3 } from "../../tables-tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow specified modules when loaded by `import`. */
export class NoRestrictedImports implements Value {
  constructor(
    readonly base: Restrictions,
    /**
     * The paths that set `allowTypeImports`. A type-only import of one of these isn't checked at all, not even against
     * restrictions that don't set it.
     */
    readonly allowedTypeImportPaths: Pinned<Vec<Bytes>>,
    readonly allowedTypeImportMatchers: Pinned<Vec<Pinned<IgnoreRules>>>,
    readonly allowedTypeImportRegexes: Pinned<Vec<Pinned<Regex>>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-restricted-imports", Kind.Suggestion).deprecated().withExtendsBaseRule("no-restricted-imports");
  }

  static get ON(): Pinned<On> {
    return NO_RESTRICTED_IMPORTS_ON;
  }

  isAllowedTypeImport(source: Bytes): boolean {
    const all = this.allowedTypeImportPaths.all();
    return (
      all.some(x => isSame(x, source)) ||
      this.allowedTypeImportMatchers.all().some(x => x.ignores(source)) ||
      this.allowedTypeImportRegexes.all().some(x => x.test(source))
    );
  }

  static new(options: Lasting<Json[]>): NoRestrictedImports {
    const rule = new NoRestrictedImports(
      /* base */ Restrictions.new(options),
      /* allowedTypeImportPaths */ new Vec<Bytes>(),
      /* allowedTypeImportMatchers */ new Vec<Pinned<IgnoreRules>>(),
      /* allowedTypeImportRegexes */ new Vec<Pinned<Regex>>(),
    );
    for (const option of restrictedPaths(options)) {
      const path = objectOf(option);
      if (objectBoolOr(path, "allowTypeImports", false)) {
        const name = objectStr(path, "name");
        if (name !== null) rule.allowedTypeImportPaths.push(bytesNear(name));
      }
    }
    for (const option of restrictedPatterns(options)) {
      const pattern = objectOf(option);
      if (!objectBoolOr(pattern, "allowTypeImports", false)) continue;
      const isCaseSensitive = objectBoolOr(pattern, "caseSensitive", false);
      if (objectHas(pattern, "group")) {
        const group = pinned(objectStrings(pattern, "group"));
        const matcher = pinned(ignoreRules(group.all(), !isCaseSensitive));
        rule.allowedTypeImportMatchers.push(matcher);
      }
      const regex = objectStr(pattern, "regex");
      if (regex !== null && regex !== "") {
        const result = caught((): Pinned<Regex> => Regex.new(regex, isCaseSensitive ? "u" : "iu"), ThrownValidatorSyntaxError);
        if (!(result instanceof ThrownValidatorSyntaxError)) rule.allowedTypeImportRegexes.push(result);
      }
    }
    return rule;
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withStmts(ON_TABLE_3);
    if (file.language.isOxlint) on = on.withExprs([ExprTag.ImportCall]);
    return on.copy();
  }

  start(given: File): Pinned<SideEffectImports> | null {
    "use inline";
    if (this.base.isEmpty()) return null;
    return SideEffectImports.default();
  }

  onExpr(call: Expr, cx: Pinned<Cx<NoRestrictedImports, Pinned<SideEffectImports>>>): void {
    this.base.checkImportCall(cx, call);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoRestrictedImports, Pinned<SideEffectImports>>>): void {
    // In oxlint `allowTypeImports` only applies to the restriction that sets it, as in ESLint's rule.
    if (cx.base.file.language.isOxlint) {
      this.base.check(cx, statement, Dialect.TypeScript);
      return;
    }
    const isAllowed2 =
      statement.tag() !== StmtTag.ExportStar &&
      isTypeOnly(statement) &&
      isSomeAnd(importSource(statement, Dialect.TypeScript), importSource2 => this.isAllowedTypeImport(importSource2));
    if (!isAllowed2) this.base.check(cx, statement, Dialect.TypeScript);
  }
}

export const NO_RESTRICTED_IMPORTS_ON: Pinned<On> = On.new().withStmts(ON_TABLE_3).withExprs([ExprTag.ImportCall]);
