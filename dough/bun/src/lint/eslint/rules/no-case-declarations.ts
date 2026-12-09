"use on demand";
"use among threads";
import { trimAsciiEnd } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { slice } from "../../../ahead.ts";
import { type Case, Stmt, StmtKindTag, VarDecl } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow lexical declarations in case clauses. */
export class NoCaseDeclarations implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-case-declarations", Kind.Suggestion).getHasSuggestions().recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().cases();
  }

  static new(given: Lasting<Json[]>): NoCaseDeclarations {
    return new NoCaseDeclarations();
  }

  onCase(case_: Case, cx: Pinned<Cx<NoCaseDeclarations>>): void {
    const body = case_.body();
    for (const statement of body.each(Stmt)) {
      if (!isLexicalDeclaration(statement)) continue;
      const reportSpan = cx.base.file.language.isOxlint ? keyword(statement) : statement.span();
      const report = pinned(cx.report(reportSpan, UNEXPECTED).hint("Every case can see it. Wrap this case in { }."));
      const gone = pinned(
        report.suggestBehaviorChange(ADD_BRACKETS, [], (fixer): [Pinned<Fix>, Pinned<Fix>] | null => {
          const at = body.first(Stmt);
          if (at === null) return null;
          const before = pinned(fixerInsertBefore(fixer, at, "{ "));
          const stmt = body.last(Stmt);
          if (stmt === null) return null;
          return [before, pinned(fixerInsertAfter(fixer, stmt, " }"))];
        }),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const ADD_BRACKETS: Message = Message.new("addBrackets", "Add {} brackets around the case block.");
const UNEXPECTED: Message = Message.new("unexpected", "Unexpected lexical declaration in case block.");

function isLexicalDeclaration(statement: Stmt): boolean {
  const kind = statement.kind();
  switch (kind.kind) {
    case StmtKindTag.Fn:
      // Without a body it's a `TSDeclareFunction`.
      return kind.value.hasBody();
    case StmtKindTag.Class:
      return true;
    case StmtKindTag.Var: {
      const declarations = kind.value;
      const varDecl = declarations.first(VarDecl);
      return varDecl !== null && varDecl.varKind() !== VarKind.Var;
    }
    default:
      return false;
  }
}

/**
 * Where oxlint reports: as many bytes from the start as the length of `function`, `class`, `let`, `const`, `using` or
 * `await using`.
 */
function keyword(statement: Stmt): Span {
  const whole = statement.span();
  const kind = statement.kind();
  let len: u32;
  if (kind.kind === StmtKindTag.Fn) {
    len = 8;
  } else if (kind.kind === StmtKindTag.Var) {
    const declarations = kind.value;
    const it = declarations.first(VarDecl);
    const varKind: [VarKind, u32] | null = it !== null ? [it.varKind(), it.span().start] : null;
    if (varKind !== null && varKind[0] === VarKind.Let) {
      len = 3;
    } else if (varKind !== null && varKind[0] === VarKind.AwaitUsing) {
      const first = varKind[1];
      len = trimAsciiEnd(slice(statement.file, Span.new(whole.start, first))).length >>> 0;
    } else {
      len = 5;
    }
  } else {
    len = 5;
  }
  return Span.new(whole.start, (whole.start + len) >>> 0);
}
