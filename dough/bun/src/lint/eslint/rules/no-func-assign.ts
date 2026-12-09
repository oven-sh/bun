"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Func } from "../../ast/decl.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, DeclarationTag, Reference, newDeclaration, referenceList, variables } from "../../semantic/index.ts";
import { lineOf } from "../../source.ts";
import type { Span } from "../../span.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow reassigning `function` declarations. */
export class NoFuncAssign implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-func-assign", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(given: Lasting<Json[]>): NoFuncAssign {
    return new NoFuncAssign();
  }

  onFunc(func: Func, cx: Pinned<Cx<NoFuncAssign>>): void {
    // oxlint reports it for every function with that name, even one without a body, whatever else shares the name.
    const isOxlint = cx.base.file.language.isOxlint;
    const kind = func.kind();
    if (!(kind === FnKind.Decl || kind === FnKind.Expr) || (!func.hasBody() && !isOxlint)) return;
    // A parameter is declared before anything else with its name, so only the function's own name can be a variable
    // whose first definition is a function.
    const funcSymbol = func.symbol();
    if (!(funcSymbol !== null && funcSymbol.hasModifyingReferences())) return;
    const file = funcSymbol.file;
    const variable = funcSymbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const funcSymbolFile = funcSymbol.file;
    const funcSymbolVariable = funcSymbol.variable();
    const decls: Lasting<Decl[]> = funcSymbolVariable !== null ? variables(funcSymbolFile).declarationsOf(funcSymbolVariable) : [];
    let found: Declaration | null = null;
    for (const decl of decls) {
      found = newDeclaration(funcSymbolFile, decl);
      break;
    }
    if (!(found !== null && found.kind === DeclarationTag.Fn) && !isOxlint) return;
    const ofVariable = referenceList(funcSymbol.file).ofVariable(funcSymbol.index);
    const list = referenceList(funcSymbol.file).all.all();
    let previous: Span | null = null;
    for (const item of ofVariable) {
      const reference = new Reference(funcSymbol.file, list[item]);
      const span = reference.spannedSpan();
      const old = previous;
      previous = span;
      const isOtherIdentifier = !(old !== null && old.equals(span));
      if (!(!reference.isInit() && reference.isWrite() && isOtherIdentifier)) continue;
      const gone = pinned(
        cx
          .reportReference(reference, IS_A_FUNCTION)
          .data("name", reference.getName())
          .hintWith(() => {
            const name = func.getName();
            if (name === null) return null;
            const line = lineOf(cx.base.file, name.span().start);
            return `Replaces the function declared on line ${line}.`;
          }),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const IS_A_FUNCTION: Message = Message.new("isAFunction", "'{{name}}' is a function.");
