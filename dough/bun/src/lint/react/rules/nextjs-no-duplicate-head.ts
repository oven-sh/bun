"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { ImportSpec } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  newDeclaration,
  nodeScope,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const HEAD_BIT: u32 = bitOfName("Head");

/** Prevent duplicate usage of `<Head>` in `pages/_document.js`. */
export class NoDuplicateHead implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-duplicate-head", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]);
  }

  static new(given: Lasting<Json[]>): NoDuplicateHead {
    return new NoDuplicateHead();
  }

  start(file: File): true | null {
    if (!mentionsBit(file, HEAD_BIT) || !file.hasExprs([ExprTag.Jsx])) return null;
    return true;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoDuplicateHead>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Import) return;
    const import_ = kind.value;
    const iterator: Pinned<Iter<ImportSpec>> = import_.named().iter();
    const ident = import_.default();
    const all: Lasting<Ident[]> = ident !== null ? [ident] : [];
    const namespace = import_.namespace();
    const idents: Lasting<Ident[]> = namespace !== null ? [namespace] : [];
    let found: Ident | null = null;
    outer: {
      for (const item of all) {
        if (item.name.is("Head")) {
          found = item;
          break outer;
        }
      }
      for (const ident of idents) {
        if (ident.name.is("Head")) {
          found = ident;
          break outer;
        }
      }
      for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
        const local = next.local();
        if (local.name.is("Head")) {
          found = local;
          break outer;
        }
      }
    }
    const head = found;
    if (head === null) return;
    if (stmt.parent().kind !== NodeKind.File) return;
    const isType = import_.isTypeOnly() || import_.named().some(ImportSpec, it => it.isTypeOnly() && it.local().name.eq2(head.name));
    const it = nodeScope({ kind: NodeKind.Stmt, value: import_.stmt() }).getName(head.name);
    let symbol2: SemanticSymbol | null;
    if (it !== null) {
      let holds = !isType;
      if (holds) {
        const file = it.file;
        const variable = it.variable();
        const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        const file2 = it.file;
        const variable2 = it.variable();
        const decls2: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
        let declaration: Declaration | null = null;
        for (const item of decls2) {
          declaration = newDeclaration(file2, item);
          break;
        }
        if (
          declaration !== null &&
          (declaration.kind === DeclarationTag.ImportDefault || declaration.kind === DeclarationTag.ImportNamespace)
        ) {
          holds = declaration.value.eq(import_);
        } else if (declaration !== null && declaration.kind === DeclarationTag.ImportSpec) {
          holds = declaration.value.import().eq(import_);
        } else {
          holds = false;
        }
      }
      symbol2 = holds ? it : null;
    } else {
      symbol2 = null;
    }
    const symbols: Lasting<SemanticSymbol[]> = symbol2 !== null ? [symbol2] : [];
    const vec = pinned(new Vec<[Expr, Jsx]>());
    for (const part of symbols) {
      const ofVariable = referenceList(part.file).ofVariable(part.index);
      const list = referenceList(part.file).all.all();
      for (const item of ofVariable) {
        const f = (reference: Reference): [Expr, Jsx] | null => {
          const name = reference.expr();
          if (name === null) return null;
          const parent = name.parent();
          if (parent.kind === NodeKind.Expr) {
            const element = parent.value;
            const kind = element.kind();
            if (kind.kind === ExprKindTag.Jsx) {
              const jsx = kind.value;
              if (jsx.tag()?.eq2(name) === true) return [name, jsx];
            }
            return null;
          }
          return null;
        };
        const expr = f(new Reference(part.file, list[item]));
        if (expr === null) continue;
        vec.push(expr);
      }
    }
    let elements = vec.all();
    const left = elements;
    if (left.length > 0) elements = subarray(left, 1);
    const expr = left.length > 0 ? left[0] : null;
    const left2 = elements;
    if (left2.length > 0) elements = subarray(left2, 1);
    if (expr !== null && left2.length > 0) {
      const first = expr[0];
      const second = left2[0][0];
      const report = pinned(cx.report(first, NO_DUPLICATE_HEAD).label(second, ""));
      let sum = report;
      for (const expr of elements) {
        const f = (report: Pinned<Report>, [further]: [Expr, Jsx]): Pinned<Report> => {
          return pinned(report.label(further, ""));
        };
        sum = f(sum, expr);
      }
      sum.drop();
    }
  }
}

const NO_DUPLICATE_HEAD: Message = Message.new("", "Do not include multiple instances of `<Head/>`");
