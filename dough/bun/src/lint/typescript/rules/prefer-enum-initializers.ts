"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { EnumMember, KeyKindTag } from "../../ast/decl.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerReplace2 } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Require each enum member value to be explicitly initialized. */
export class PreferEnumInitializers implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-enum-initializers", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Enum]);
  }

  static new(given: Lasting<Json[]>): PreferEnumInitializers {
    return new PreferEnumInitializers();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<PreferEnumInitializers>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Enum) return;
    const declaration = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    let count = 0;
    for (const member of declaration.members().each(EnumMember)) {
      const i = count++;
      // oxlint skips members whose name is a string.
      if (member.init() !== null) continue;
      if (isOxlint) {
        const key = member.key();
        const keyKind = key !== null ? key.kind : null;
        if (!(keyKind !== null && keyKind.kind === KeyKindTag.Ident)) continue;
      }
      const name = member.text();
      let report: Pinned<Report> = cx.report(member, DEFINE_INITIALIZER).data<Bytes>("name", name);
      let reportLives = true;
      try {
        const suggestions = pinned(Buf.ofText(String(i)));
        const suggestions2 = pinned(Buf.ofText(String(i + 1)));
        const suggestions3 = pinned(concat(letters("'"), name, letters("'")));
        for (const item of [suggestions, suggestions2, suggestions3] as const) {
          const suggested = item.bytes();
          reportLives = false;
          const next = pinned(
            report.suggestWith(
              DEFINE_INITIALIZER_SUGGESTION,
              [
                ["name", name],
                ["suggested", suggested],
              ],
              (fixer: File): Pinned<Fix> => fixerReplace2<EnumMember, Pinned<Buf>>(fixer, member, concat(name, letters(" = "), suggested)),
            ),
          );
          if (reportLives) report.drop();
          report = next;
          reportLives = true;
        }
      } finally {
        if (reportLives) report.drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const DEFINE_INITIALIZER: Message = Message.new("defineInitializer", "The value of the member '{{ name }}' should be explicitly defined.");
const DEFINE_INITIALIZER_SUGGESTION: Message = Message.new("defineInitializerSuggestion", "Can be fixed to {{ name }} = {{ suggested }}");
