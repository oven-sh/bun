"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { global } from "../../linter/globals/index.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, type SemanticSymbol, declarationNameSpan, newDeclaration, nodeScope, variables } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow labels that share a name with a variable. */
export class NoLabelVar implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-label-var", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Labeled]);
  }

  static new(given: Lasting<Json[]>): NoLabelVar {
    return new NoLabelVar();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoLabelVar>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Labeled) return;
    const label = kind.label;
    const variable = nodeScope({ kind: NodeKind.Stmt, value: stmt }).resolveName(label);
    // oxlint only knows what the file declares.
    if (variable !== null || (!cx.base.file.language.isOxlint && global(cx.base.file, label.bytes()) !== null)) {
      // oxlint reports at the variable's declaration.
      let declared: Span | null;
      if (variable !== null && cx.base.file.language.isOxlint) {
        const f = (it: SemanticSymbol): Span | null => {
          const file = it.file;
          const variable = it.variable();
          const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
          const file2 = it.file;
          const variable2 = it.variable();
          const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
          let semanticDeclaration: Declaration | null = null;
          for (const decl of decls) {
            semanticDeclaration = newDeclaration(file2, decl);
            break;
          }
          if (semanticDeclaration === null) return null;
          return declarationNameSpan(semanticDeclaration);
        };
        declared = f(variable);
      } else {
        declared = null;
      }
      const start = stmt.span().start;
      const gone = pinned(
        cx
          .report(declared ?? stmt.span(), IDENTIFIER_CLASH_WITH_LABEL)
          .data("name", label)
          .labelsWith(labels => {
            labels.push(Span.new(start, (start + 1) >>> 0), "Label with the same name.");
          }),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const IDENTIFIER_CLASH_WITH_LABEL: Message = Message.new("identifierClashWithLabel", "Found identifier with same name as label.");
