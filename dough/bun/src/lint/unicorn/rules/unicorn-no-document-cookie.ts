"use on demand";
"use among threads";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { plain, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, type SemanticSymbol, declarationNode, newDeclaration, variables } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { IdMap } from "../../types/id-set.ts";
import { TIMER_NAME_TABLE } from "./tables.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

const COOKIE_BIT: u32 = bitOfName("cookie");

const DOCUMENT_BIT: u32 = bitOfName("document");

/** Disallows direct use of `document.cookie`. */
export class NoDocumentCookie implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-document-cookie", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]);
  }

  static new(given: Lasting<Json[]>): NoDocumentCookie {
    return new NoDocumentCookie();
  }

  start(file: File): Pinned<IdMap<SemanticSymbol, boolean>> | null {
    if (!mentionsBit(file, COOKIE_BIT) || !mentionsBit(file, DOCUMENT_BIT)) return null;
    return IdMap.default<SemanticSymbol, boolean>(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32));
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoDocumentCookie, Pinned<IdMap<SemanticSymbol, boolean>>>>): void {
    const left = e.left();
    if (left !== null && staticPropertyName(left)?.is("cookie") === true) {
      const it = left.object();
      if (it !== null && isDocumentCookieReference(it, cx.state)) cx.report(left, NO_DOCUMENT_COOKIE).drop();
    }
  }
}

const NO_DOCUMENT_COOKIE: Message = Message.new("", "Do not use `document.cookie` directly.");

/**
 * True for `document`, `window.document`, or a variable initialized with one of them. `known` caches the answer for
 * every variable it follows, so `const b = a, c = b ..` is only followed once.
 */
function isDocumentCookieReference(expr: Expr, known: Pinned<IdMap<SemanticSymbol, boolean>>): boolean {
  const followedVariables = pinned(new Vec<SemanticSymbol>(64));
  let next = plain(expr);
  let isDocument: boolean;
  for (;;) {
    if (next === null) {
      isDocument = false;
      break;
    }
    const name = next.asIdent();
    if (name === null) {
      isDocument = staticPropertyName(next)?.is("document") === true;
      if (isDocument) {
        const atObject = next.object();
        const name = atObject !== null ? atObject.asIdent() : null;
        isDocument = name === null || name.isAny(TIMER_NAME_TABLE);
      }
      break;
    }
    if (name.is("document")) {
      isDocument = true;
      break;
    }
    const variable = next.symbol();
    if (variable === null) {
      isDocument = false;
      break;
    }
    // oxlint never returns from `var a = b, b = a`. Here a variable that's still being followed counts as not
    // `document`.
    let isNew: boolean = false;
    const to = known.ids.getOrInsertWithVec(variable.index, () => {
      isNew = true;
      return false;
    });
    const isKnown = aimed<boolean>(to);
    if (!isNew) {
      isDocument = isKnown;
      break;
    }
    followedVariables.push(variable);
    const file = variable.file;
    const variable2 = variable.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    const variableFile = variable.file;
    const variable3 = variable.variable();
    const decls: Lasting<Decl[]> = variable3 !== null ? variables(variableFile).declarationsOf(variable3) : [];
    let semanticDeclaration: Declaration | null = null;
    for (const decl of decls) {
      semanticDeclaration = newDeclaration(variableFile, decl);
      break;
    }
    const node2: Node | null = semanticDeclaration !== null ? declarationNode(semanticDeclaration) : null;
    if (!(node2 !== null && node2.kind === NodeKind.VarDecl)) {
      isDocument = false;
      break;
    }
    const varDecl = node2.value;
    const init = varDecl.init();
    next = init !== null ? plain(init) : null;
  }
  for (const followedVariable of followedVariables.all()) known.insert(followedVariable, isDocument);
  return isDocument;
}
