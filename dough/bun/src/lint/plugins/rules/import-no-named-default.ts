"use on demand";
"use among threads";
import type { ImportSpec } from "../../ast/decl.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid named default exports. */
export class NoNamedDefault implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-named-default", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().importSpecs();
  }

  static new(given: Lasting<Json[]>): NoNamedDefault {
    return new NoNamedDefault();
  }

  onImportSpec(specifier: ImportSpec, cx: Pinned<Cx<NoNamedDefault>>): void {
    if (specifier.isTypeOnly() || !specifier.imported().name.is("default")) return;
    // oxlint reports the imported name.
    if (cx.base.file.language.isOxlint) {
      cx.report(specifier.imported(), OXLINT).drop();
      return;
    }
    cx.report(specifier.local(), USE_DEFAULT_IMPORT).data("name", specifier.local()).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const USE_DEFAULT_IMPORT: Message = Message.new("", "Use default import syntax to import '{{name}}'.");
const OXLINT: Message = Message.new("", "Replace default import with named import.");
