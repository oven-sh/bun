"use on demand";
"use among threads";
import { isSame } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { wtf8LenUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import type { VarDecl } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Config, type Finding, enclosingDeclaredNamespace, hasDeclare } from "../../eslint/rules/init-declarations.ts";
import { optionsStr } from "../../options.ts";
import { Kind, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { position } from "../../source.ts";
import { Position } from "../../span.ts";
import { FLAGS_AMBIENT } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require or disallow initialization in variable declarations. */
export class InitDeclarations implements Value {
  constructor(
    readonly config: Config,
    /** Without options, upstream passes its context to ESLint's rule, which then finds no mode and reports nothing. */
    readonly hasMode: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("init-declarations", Kind.Suggestion).withExtendsBaseRule("init-declarations").reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().varDecls();
  }

  static new(options: Lasting<Json[]>): InitDeclarations {
    "use inline";
    return new InitDeclarations(Config.new(options), optionsStr(options, 0) !== null);
  }

  start(file: File): true | null {
    "use inline";
    // oxlint uses ESLint's rule here, which defaults to `always`. Do the same when there's no package to match.
    const language = file.language;
    if (!this.hasMode && !language.isOxlint && !language.hasNoForeignConfig) return null;
    return true;
  }

  onVarDecl(decl: VarDecl, cx: Pinned<Cx<InitDeclarations>>): void {
    "use inline";
    const found = this.config.check(decl);
    if (found !== null) this.report(decl, found, cx);
  }

  report(decl: VarDecl, found: Finding, cx: Pinned<Cx<InitDeclarations>>): void {
    "use noinline";
    const config = this.config;
    if (
      (decl.flags() & FLAGS_AMBIENT) !== 0 &&
      (hasDeclare(found.declaration) || (!config.isNever && enclosingDeclaredNamespace(found.declaration) !== null))
    )
      return;
    if (decl.init() !== null) {
      const report = pinned(cx.report(decl, found.message).calledWith(found.declaration));
      report.data("idName", found.name).drop();
      return;
    }
    // oxlint's span includes the type annotation.
    if (cx.base.file.language.isOxlint) {
      const report = pinned(cx.report(decl.bindingSpan(), found.message));
      report.calledWith(found.declaration).data("idName", found.name).drop();
      return;
    }
    // Without the type annotation: the span is as many columns wide as the name is long.
    const pat = decl.pat();
    const report = pinned(cx.report(pat, found.message).data("idName", found.name));
    let reportLives = true;
    try {
      if (!isSame(pat.text(), found.name.bytes())) {
        const start = position(cx.base.file, pat.span().start);
        reportLives = false;
        report.endAt(new Position(start.line, (start.column + wtf8LenUtf16(found.name.bytes())) >>> 0)).drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }
}
