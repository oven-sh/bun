"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type Func, Param } from "../../ast/decl.ts";
import type { Name } from "../../ast/name.ts";
import { type Pat, PatTag } from "../../ast/pat.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, DeclarationTag, type SemanticSymbol, newDeclaration, variables } from "../../semantic/index.ts";
import { tokenBefore } from "../../tokens/index.ts";
import { getOpeningParenOfParams } from "../../utils/ast-utils.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow duplicate arguments in `function` definitions. */
export class NoDupeArgs implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-dupe-args", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  checkParams(func: Func, cx: Pinned<Cx<NoDupeArgs>>): void {
    // Only a `FunctionDeclaration` or a `FunctionExpression`.
    if (!func.hasBody()) return;
    switch (func.kind()) {
      case FnKind.Decl:
      case FnKind.Expr:
      case FnKind.Method:
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor:
        break;
      default:
        return;
    }
    const params = func.params();
    const len = params.getLen(Param);
    if (len === 0) return;
    if (len === 1) {
      const param = params.first(Param);
      if (param !== null && param.pat().tag() === PatTag.Ident) return;
    }
    // Each name that's declared more than once, in order of first declaration.
    const names = pinned(new Vec<Name>(64));
    for (const param of params.each(Param)) {
      param.pat().forEachBinding(binding => {
        const bindingSymbol = binding.symbol();
        const all: Lasting<SemanticSymbol[]> = bindingSymbol !== null ? [bindingSymbol] : [];
        const vec = pinned(new Vec<Declaration>());
        for (const part of all) {
          const file = part.file;
          const variable = part.variable();
          const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
          for (const decl of decls) vec.push(newDeclaration(file, decl));
        }
        let left = vec.all();
        let found: Pat | null = null;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const def = left2[0];
          const pat = def.kind === DeclarationTag.Param ? def.value : null;
          if (pat === null) continue;
          found = pat;
          break;
        }
        if (found !== null && found.eq(binding)) {
          let pat: Pat | null = null;
          for (;;) {
            const left2 = left;
            if (left2.length === 0) break;
            left = subarray(left2, 1);
            const def = left2[0];
            const declarationPat = def.kind === DeclarationTag.Param ? def.value : null;
            if (declarationPat === null) continue;
            pat = declarationPat;
            break;
          }
          if (pat !== null) {
            const ident = binding.asIdent();
            if (ident !== null) names.push(ident);
            return;
          }
        }
      });
    }
    for (const name of names.all()) {
      const open = getOpeningParenOfParams(func);
      const body = func.bodySpan();
      if (!(open !== null && body !== null)) return;
      const last = tokenBefore(cx.base.file, body);
      if (last === null) return;
      cx.report(open.to(last.span()), UNEXPECTED).data("name", name).drop();
    }
  }

  static new(given: Lasting<Json[]>): NoDupeArgs {
    return new NoDupeArgs();
  }

  onFunc(func: Func, cx: Pinned<Cx<NoDupeArgs>>): void {
    this.checkParams(func, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Duplicate param '{{name}}'.");
