"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { at2 } from "../../../../rust/lists.ts";
import { bitOf } from "dough";
import { ImportSpec } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx, type JsxChild, JsxChildKind } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Child, ChildKind } from "../jsx.ts";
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
import type { Json } from "../../../sema/json.ts";

/**
 * Prevent usage of `next/script` in `next/head` component. `TITLE`: prevent usage of `<title>` with `Head` component
 * from `next/document`.
 */
export class NoElementInHead<TITLE_ extends Exact<boolean>> implements Value {
  constructor(readonly title: TITLE_) {}

  static META<TITLE_ extends Exact<boolean>>(title: TITLE_): Pinned<Meta> {
    "use inline";
    return Meta.oxlint(Plugin.Nextjs, at2(TEXTS, bitOf(title))[0], Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]);
  }

  static new<TITLE_ extends Exact<boolean>>(given: Lasting<Json[]>, title: TITLE_): NoElementInHead<TITLE_> {
    return new NoElementInHead<TITLE_>(title);
  }

  start(file: File): true | null {
    const [, module, element] = at2(TEXTS, bitOf(this.title));
    return (mentionsBit(file, bitOfName(module)) && mentionsBit(file, bitOfName(element))) || null;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoElementInHead<TITLE_>>>): void {
    const [, module, elementName] = at2(TEXTS, bitOf(this.title));
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Import) return;
    const import_ = kind.value;
    const title = this.title;
    let local: Ident | null;
    if (title) {
      // The first name in the braces, whatever it is.
      const named = import_.named().first(ImportSpec);
      local = named !== null ? named.local() : null;
    } else {
      local = import_.default();
    }
    if (!(local !== null && import_.spec().is(module))) return;
    const local2 = local;
    const isType = import_.isTypeOnly() || import_.named().some(ImportSpec, it => it.isTypeOnly() && it.local().name.eq2(local2.name));
    const it = nodeScope({ kind: NodeKind.Stmt, value: import_.stmt() }).getName(local2.name);
    let symbol2: SemanticSymbol | null;
    if (it !== null) {
      let holds: boolean = !isType;
      if (holds) {
        const file = it.file;
        const variable = it.variable();
        const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        const file2 = it.file;
        const variable2 = it.variable();
        const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
        let found: Declaration | null = null;
        for (const decl of decls) {
          found = newDeclaration(file2, decl);
          break;
        }
        if (found !== null && (found.kind === DeclarationTag.ImportDefault || found.kind === DeclarationTag.ImportNamespace)) {
          holds = found.value.eq(import_);
        } else if (found !== null && found.kind === DeclarationTag.ImportSpec) {
          holds = found.value.import().eq(import_);
        } else {
          holds = false;
        }
      }
      symbol2 = holds ? it : null;
    } else {
      symbol2 = null;
    }
    const all: Lasting<SemanticSymbol[]> = symbol2 !== null ? [symbol2] : [];
    for (const part of all) {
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
        const [name, head] = expr;
        const iterator = pinned(head.childrenWithWhitespace());
        for (let child: JsxChild | null = iterator.next(); child !== null; child = iterator.next()) {
          let child2: Child;
          if (child.kind === JsxChildKind.Whitespace) {
            const span = child.value;
            child2 = { kind: ChildKind.Text, value: slice(cx.base.file, span) };
          } else {
            const e = child.value;
            const kind = e.kind();
            matched: {
              switch (kind.kind) {
                case ExprKindTag.Spread:
                  if (e.jsxContainerSpan() !== null) {
                    child2 = { kind: ChildKind.Spread };
                    break matched;
                  }
                  break;
              }
              if (e.jsxContainerSpan() !== null) {
                child2 = { kind: ChildKind.ExpressionContainer, value: e };
                break matched;
              }
              switch (kind.kind) {
                case ExprKindTag.Jsx: {
                  const jsx = kind.value;
                  if (jsx.isFragment()) {
                    child2 = { kind: ChildKind.Fragment, value: jsx };
                    break matched;
                  }
                  const jsx2 = kind.value;
                  child2 = { kind: ChildKind.Element, value: jsx2 };
                  break matched;
                }
              }
              child2 = { kind: ChildKind.Text, value: e.text() };
            }
          }
          if (child2.kind === ChildKind.Element && child2.value.tag()?.isIdent(elementName) === true) {
            cx.report(name, at2(MESSAGES, bitOf(this.title))).drop();
          }
        }
      }
    }
  }
}

/** [rule name, module, element] */
const TEXTS: [[string, string, string], [string, string, string]] = [
  ["no-script-component-in-head", "next/head", "Script"],
  ["no-title-in-document-head", "next/document", "title"],
];

const MESSAGES: [Message, Message] = [
  Message.new("", "Prevent usage of `next/script` in `next/head` component."),
  Message.new("", "Prevent usage of `<title>` with `Head` component from `next/document`."),
];
