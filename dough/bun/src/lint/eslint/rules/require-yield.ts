"use on demand";
"use among threads";
import { subarray } from "dough";
import type { Func } from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import { Stmt } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { getFunctionHeadLoc } from "../../utils/ast-utils.ts";
import { EMPTY_ID_LIST } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require generator functions to contain `yield`. */
export class RequireYield implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("require-yield", Kind.Suggestion).recommended().reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(given: Lasting<Json[]>): RequireYield {
    return new RequireYield();
  }

  onFunc(func: Func, cx: Pinned<Cx<RequireYield>>): void {
    if (func.isGenerator()) {
      const bodyStatements = func.bodyStatements();
      if (bodyStatements !== null && !bodyStatements.isEmpty(Stmt)) {
        const { file, id: at } = func;
        const [from2, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].yields : EMPTY_ID_LIST).range();
        const ids: Lasting<u32[]> = from2 <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from2, to) : [];
        let found: Expr | null = null;
        for (const id of ids) {
          found = Expr.new(file, id);
          break;
        }
        if (found === null) {
          // oxlint points at the function's name, if the function itself has one.
          // Before ESLint 10 it's the whole function.
          const name = func.getName();
          const location =
            cx.base.file.language.eslintMajor < 10
              ? func.estreeSpan()
              : !cx.base.file.language.isOxlint
                ? getFunctionHeadLoc(func)
                : name !== null
                  ? name.span()
                  : func.estreeSpan();
          cx.report(location, MISSING_YIELD).drop();
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const MISSING_YIELD: Message = Message.new("missingYield", "This generator function does not have 'yield'.");
