"use on demand";
"use among threads";
import { programSpan, span } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { SourceType } from "../../language.ts";
import { usesTypescriptParser } from "../../linter/globals/index.ts";
import { isModule } from "../import-export-record.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { hasModuleSyntax } from "../../utils/oxlint.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid potentially ambiguous parse goal (`script` vs. `module`). */
export class Unambiguous implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "unambiguous", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): Unambiguous {
    return new Unambiguous();
  }

  start(file: File): true | null {
    "use inline";
    // oxlint also checks scripts. For its parser `import.meta` and `await` make a file a module too.
    // Don't use `File.language` here. A file that's CommonJS only because it has no `import` is exactly what
    // this rule reports.
    const isUnambiguous = file.language.isOxlint
      ? hasModuleSyntax(file)
      : file.configuredLanguage.scopeSourceType() !== SourceType.Module || isModule(file);
    return !isUnambiguous ? true : null;
  }

  finish(cx: Pinned<Cx<Unambiguous>>): void {
    if (cx.base.file.language.isOxlint) {
      // oxlint reports the start of the file.
      // espree's `Program` spans the whole text.
      cx.report(Span.default(), OXLINT).drop();
      return;
    }
    if (usesTypescriptParser(cx.base.file)) {
      cx.report(programSpan(cx.base.file), AMBIGUOUS).drop();
      return;
    }
    cx.report(span(cx.base.file), AMBIGUOUS).drop();
  }
}

const AMBIGUOUS: Message = Message.new("", "This module could be parsed as a valid script.");
const OXLINT: Message = Message.new("", "This module could be mistakenly parsed as script instead of module");
