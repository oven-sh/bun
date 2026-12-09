"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Records } from "../../../../rust/records.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { ExportSpec } from "../../ast/decl.ts";
import { type Iter, body } from "../../ast/index.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Parser, SourceType } from "../../language.ts";
import { exportDeclarationSpan, isExportDeclaration } from "../../oxlint/import.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Json, jsonAsStr, jsonGet } from "../../../sema/json.ts";

/** Forbid named exports. */
export class NoNamedExport implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-named-export", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoNamedExport {
    return new NoNamedExport();
  }

  start(file: File): true | null {
    const language = file.language;
    // upstream's `sourceType`: the one in `parserOptions`, whatever its value. For espree, ESLint sets it there
    // itself.
    const json = jsonGet(language.parserOptions, letters("sourceType"));
    const configuredSourceType = json !== null && language.parser !== Parser.Espree ? json : null;
    const isModule =
      configuredSourceType !== null
        ? isSomeAnd(jsonAsStr(configuredSourceType), str => isText(str, "module"))
        : language.sourceType === SourceType.Module;
    // oxlint doesn't check the source type.
    return language.isOxlint || isModule ? true : null;
  }

  finish(cx: Pinned<Cx<NoNamedExport>>): void {
    const iters = pinned(new Records<Iter<Stmt>>(224));
    iters.push(body(cx.base.file).iter());
    const pending = iters;
    const next = (): Stmt | null => {
      for (;;) {
        const last = pending.length - 1;
        if (pending.length === 0) return null;
        const stmt = pending.room[last].next(Stmt);
        if (stmt === null) {
          pending.length > 0 ? pinned(pending.pop()) : null;
          continue;
        }
        const kind = stmt.kind();
        if (kind.kind === StmtKindTag.Module) {
          const module = kind.value;
          pending.push(module.innermost().body().iter());
        }
        return stmt;
      }
    };
    for (let stmt = next(); stmt !== null; stmt = next()) {
      const kind = stmt.kind();
      const isNamed =
        kind.kind === StmtKindTag.ExportStar
          ? true
          : kind.kind === StmtKindTag.ExportNamed
            ? kind.value.items().isEmpty(ExportSpec) || kind.value.items().some(ExportSpec, item => !item.exported().name.is("default"))
            : isExportDeclaration(stmt);
      if (isNamed) cx.report(exportDeclarationSpan(stmt), NO_NAMED_EXPORT).drop();
    }
  }
}

const NO_NAMED_EXPORT: Message = Message.new("", "Named exports are not allowed.");
