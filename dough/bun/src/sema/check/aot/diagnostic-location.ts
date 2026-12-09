"use on demand";
"use among threads";
import type { Decl } from "../../bind/index.ts";
import { startOf } from "../errors.ts";
import { NOWHERE } from "../explain.ts";
import type { Checker } from "../flow.ts";
import { type Query, QueryKind, checkerHir, currentNode, spanOfCurrentNode } from "../index.ts";
import type { Reported } from "../sink.ts";
import { endOfExpr } from "../spans.ts";
import type { ExprId, FnId, PatId } from "../../hir.ts";
import { declToNode } from "../../node.ts";
import type { FileId, Sym } from "../../program.ts";
import { listDeref } from "../../util.ts";

export function locateGlobalDiagnostic(self: Checker, owner: Query | null, diagnostic: Pinned<Reported>): void {
  if (diagnostic.file !== NOWHERE[0] || !self.files.codeGraph.isCompileBuild) return;
  const all: Lasting<Query[]> = owner !== null ? [owner] : [];
  const querys = self.stack.all();
  let found: [u32, u32, u32] | null = null;
  outer: {
    for (const item of all) {
      const location = queryLocation(self, item);
      if (location !== null) {
        found = location;
        break outer;
      }
    }
    for (let i = querys.length - 1; i >= 0; i--) {
      const location = queryLocation(self, querys[i]);
      if (location !== null) {
        found = location;
        break outer;
      }
    }
  }
  let location: [FileId, u32, u32] | null;
  if (found !== null) {
    location = found;
  } else {
    const f = (): [FileId, u32, u32] | null => {
      const current = currentNode(self) ?? self.currentSourceElement;
      if (current === null) return null;
      return spanOfCurrentNode(self, current);
    };
    location = f();
  }
  if (location !== null) {
    const [file, start, end] = location;
    diagnostic.file = file;
    diagnostic.start = start;
    diagnostic.end = end;
  }
}

function queryLocation(self: Checker, query: Query): [FileId, u32, u32] | null {
  let file: FileId;
  let e: ExprId;
  let file2: FileId;
  let function_: FnId;
  let file3: FileId;
  let pattern: PatId;
  let symbol: Sym;
  arm4: {
    arm3: {
      arm2: {
        switch (query.kind) {
          case QueryKind.Expr: {
            const { first: file2, second: e2 } = query;
            file = file2;
            e = e2;
            break;
          }
          case QueryKind.ExprInFlowLoop: {
            const { first: file2, second: e2 } = query;
            file = file2;
            e = e2;
            break;
          }
          case QueryKind.Call: {
            const { first: file2, second: e2 } = query;
            file = file2;
            e = e2;
            break;
          }
          case QueryKind.Return: {
            const { first: file, second: function2 } = query;
            file2 = file;
            function_ = function2;
            break arm2;
          }
          case QueryKind.ReturnAtFirstLook: {
            const { first: file, second: function2 } = query;
            file2 = file;
            function_ = function2;
            break arm2;
          }
          case QueryKind.Pat: {
            const { first: file, second: pattern2 } = query;
            file3 = file;
            pattern = pattern2;
            break arm3;
          }
          case QueryKind.ParameterSymbol: {
            const { first: file, second: pattern2 } = query;
            file3 = file;
            pattern = pattern2;
            break arm3;
          }
          case QueryKind.Symbol:
            symbol = query.value;
            break arm4;
          case QueryKind.Declared:
            symbol = query.value;
            break arm4;
          case QueryKind.Bases:
            symbol = query.value;
            break arm4;
          case QueryKind.BaseConstructor:
            symbol = query.value;
            break arm4;
          default:
            return null;
        }
        return [file, startOf(self, file, e), endOfExpr(self, file, e)];
      }
      return [file2, checkerHir(self, file2).fns[function_].start, 0];
    }
    return [file3, checkerHir(self, file3).pats[pattern].pos, 0];
  }
  const all = listDeref<[FileId, Decl]>(self.files.declsOf(symbol));
  if (all.length === 0) return null;
  const [file4, declaration] = all[0];
  const hir = checkerHir(self, file4);
  return [file4, hir.start(hir.node(declaration, declToNode)), 0];
}
