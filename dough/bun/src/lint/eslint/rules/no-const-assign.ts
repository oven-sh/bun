"use on demand";
"use among threads";
import { asUtf8 } from "../../../../rust/highway.ts";
import { pinned } from "../../../../rust/vec.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { lineOf } from "../../source.ts";
import type { Span } from "../../span.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow reassigning `const`, `using`, and `await using` variables. */
export class NoConstAssign implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-const-assign", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().symbols();
  }

  static new(given: Lasting<Json[]>): NoConstAssign {
    return new NoConstAssign();
  }

  start(file: File): true | null {
    return file.hasStmts([StmtTag.Var]) || null;
  }

  onSymbol(symbol: SemanticSymbol, cx: Pinned<Cx<NoConstAssign>>): void {
    if (!symbol.hasModifyingReferences()) return;
    const file = symbol.file;
    const variable = symbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    for (const item of all) {
      const declaration = newDeclaration(file, item);
      const declarationNode = lintSemanticDeclarationNode(declaration);
      if (!(declaration.kind === DeclarationTag.Var && declarationNode !== null && declarationNode.kind === NodeKind.VarDecl)) continue;
      const pat = declaration.value;
      const decl = declarationNode.value;
      const varKind = decl.varKind();
      if (!(varKind === VarKind.Const || varKind === VarKind.Using || varKind === VarKind.AwaitUsing)) continue;
      const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
      const list = referenceList(symbol.file).all.all();
      let previous: Span | null = null;
      for (const item of ofVariable) {
        const reference = new Reference(symbol.file, list[item]);
        const span = reference.spannedSpan();
        const old = previous;
        previous = span;
        const isOtherIdentifier = !(old !== null && old.equals(span));
        if (!(!reference.isInit() && reference.isWrite() && isOtherIdentifier)) continue;
        // oxlint reports at the declaration.
        const reportSpan = cx.base.file.language.isOxlint ? pat.span() : reference.span();
        const report = pinned(
          cx
            .report(reportSpan, CONST)
            .data("name", reference.getName())
            .hintWith(() => {
              const line = lineOf(cx.base.file, pat.span().start);
              return decl.varKind() === VarKind.Const
                ? `Declared with const on line ${line}. Use let if it changes.`
                : `Declared with using on line ${line}, so it can't change.`;
            }),
        );
        const gone = pinned(
          report.labelsWith(labels => {
            const name = reference.getName().bytes();
            labels.push_2(reference.span(), `${asUtf8(name)} is re-assigned here.`);
          }),
        );
        gone.drop();
      }
    }
  }
}

const CONST: Message = Message.new("const", "'{{name}}' is constant.");
