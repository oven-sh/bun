"use on demand";
"use among threads";
import { isText, startsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Prop } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Iter, body } from "../../ast/index.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fileName } from "../../oxlint/text.ts";
import { asJsxElement, getJsxAttributeName, getStringLiteralPropValue } from "../jsx.ts";
import { LINK_BIT } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prevent page-only custom fonts. */
export class NoPageCustomFont implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-page-custom-font", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): NoPageCustomFont {
    return new NoPageCustomFont();
  }

  start(file: File): Pinned<State> | null {
    return mentionsBit(file, LINK_BIT) ? State.default() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoPageCustomFont, Pinned<State>>>): void {
    const it = asJsxElement(e);
    const jsx = it !== null ? (it.tag()?.isIdent("link") === true ? it : null) : null;
    if (jsx === null) return;
    let found: boolean = false;
    for (const it of jsx.attrs().each(Prop)) {
      const jsxAttributeName = getJsxAttributeName(it);
      if (jsxAttributeName !== null && isText(jsxAttributeName, "href")) {
        const stringLiteralPropValue = getStringLiteralPropValue(it);
        if (stringLiteralPropValue !== null && startsWithText(stringLiteralPropValue, "https://fonts.googleapis.com/css")) {
          found = true;
          break;
        }
      }
    }
    if (!found) return;
    if (!startsWithText(fileName(cx.base.file.path), "_document.")) {
      cx.report(e, NOT_ADDED_IN_DOCUMENT).drop();
      return;
    }
    if (!isInsideExportDefault(e, cx.state)) cx.report(e, LINK_OUTSIDE_OF_HEAD).drop();
  }
}

const NOT_ADDED_IN_DOCUMENT: Message = Message.new(
  "",
  "Custom fonts not added in `pages/_document.js` will only load for a single page. This is discouraged.",
);

const LINK_OUTSIDE_OF_HEAD: Message = Message.new(
  "",
  "Using `<link />` outside of `<Head>` will disable automatic font optimization. This is discouraged.",
);

export class State implements Value {
  constructor(
    /** The `name` of each `export default name;`. */
    public defaultExports: Pinned<HashSet<Name, typeof OfNameName>> | null,
    /** Caches whether a node is inside the default export. */
    readonly inExportDefault: Inline<Pinned<AncestorMemo<true>>>,
  ) {}

  moved(): State {
    return new State(this.defaultExports, this.inExportDefault.moved());
  }

  static default(): State {
    return new State(null, AncestorMemo.default());
  }
}

/** Returns the `a` in `const a = ..` if `e` is the whole initializer. */
function nameOfDeclarator(e: Expr): Name | null {
  const parent = e.parent();
  if (parent.kind === NodeKind.VarDecl) {
    const declarator = parent.value;
    if (!e.isParenthesized()) return declarator.pat().asIdent();
  }
  return null;
}

/** Returns the `name` of each `export default name;`. */
function defaultExports(file: File): HashSet<Name, typeof OfNameName> {
  const iterator: Pinned<Iter<Stmt>> = body(file).iter();
  const set = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
  for (let stmt: Stmt | null = iterator.next(Stmt); stmt !== null; stmt = iterator.next(Stmt)) {
    const kind = stmt.kind();
    const name = kind.kind === StmtKindTag.ExportDefault && !kind.value.isParenthesized() ? kind.value.asIdent() : null;
    if (name === null) continue;
    set.insert(name);
  }
  return set.moved();
}

function isInsideExportDefault(e: Expr, state: Pinned<State>): boolean {
  if (state.defaultExports === null) state.defaultExports = defaultExports(e.file);
  const stateDefaultExports = state.defaultExports;
  return (
    state.inExportDefault.find({ kind: NodeKind.Expr, value: e }, (given: Node, parent: Node): true | null => {
      let holds: boolean;
      switch (parent.kind) {
        case NodeKind.Stmt: {
          const stmt = parent.value;
          holds = stmt.tag() === StmtTag.ExportDefault || stmt.isDefaultExport();
          break;
        }
        case NodeKind.Func: {
          const func = parent.value;
          const name = func.getName();
          const own = name !== null ? name.name : null;
          let name2: Name | null;
          if (own !== null) {
            name2 = own;
          } else {
            const expr = nodeAsExpr(func.owner());
            name2 = expr !== null ? nameOfDeclarator(expr) : null;
          }
          const name3 = name2;
          if (name3 !== null) {
            holds = stateDefaultExports.has(name3);
          } else {
            holds = false;
          }
          break;
        }
        case NodeKind.Class: {
          const class_ = parent.value;
          const name = class_.getName();
          const own = name !== null ? name.name : null;
          let name2: Name | null;
          if (own !== null) {
            name2 = own;
          } else {
            const expr = nodeAsExpr(class_.owner());
            name2 = expr !== null ? nameOfDeclarator(expr) : null;
          }
          const name3 = name2;
          if (name3 !== null) {
            holds = stateDefaultExports.has(name3);
          } else {
            holds = false;
          }
          break;
        }
        default:
          holds = false;
      }
      return holds ? true : null;
    }) !== null
  );
}
