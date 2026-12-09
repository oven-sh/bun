"use on demand";
"use among threads";
import type { Emitter } from "./call.ts";
import { emitterString, expr } from "./expression.ts";
import { emitterKind, emitterNode, giveUp, hasBracketSpacing, list, semicolon } from "./index.ts";
import { commaSeparated } from "./object.ts";
import { emitterToken, group, keyword, softBlockIndentWithSpace, sourceOf, space, tokenIf } from "./sink.ts";
import { statement } from "./statement.ts";
import { T } from "../lexer.ts";
import { COMMENT, DECLARATION, K, NONE, TYPE_ONLY } from "../tree.ts";
import { FormatTrailingCommas } from "../../../options.ts";

function specifier(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  tokenIf(self, node.has(TYPE_ONLY), "type ");
  sourceOf(self, node.a);
  if (node.b !== NONE) {
    space(self);
    keyword(self, "as");
    sourceOf(self, node.b);
  }
}

function specifiers(self: Pinned<Emitter>, id: u32, areAlone: boolean): void {
  const hasSpace = hasBracketSpacing(self);
  emitterToken(self, "{");
  const idList = list(self, id);
  if (idList.length !== 0) {
    done2: {
      if (idList.length === 1) {
        const only = idList[0];
        if (areAlone && !emitterNode(self, id).has(COMMENT)) {
          tokenIf(self, hasSpace, " ");
          specifier(self, only);
          tokenIf(self, hasSpace, " ");
          break done2;
        }
      }
      group(self, e => {
        softBlockIndentWithSpace(e, hasSpace, e2 => {
          commaSeparated(e2, id, FormatTrailingCommas.ES5, specifier);
        });
      });
    }
  }
  emitterToken(self, "}");
}

function sourceAndSemicolon(self: Pinned<Emitter>, source: u32): void {
  emitterString(self, source);
  const list2 = list(self, emitterNode(self, source).parent);
  if (list2.length === 1) {
    const id = list2[0];
    const hasSpace = hasBracketSpacing(self);
    emitterToken(self, " with {");
    tokenIf(self, hasSpace, " ");
    emitterToken(self, "type: ");
    emitterString(self, id);
    tokenIf(self, hasSpace, " ");
    emitterToken(self, "}");
  }
  semicolon(self);
}

export function importDeclaration(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  if ((node.has(COMMENT) || node.len > 0) && self.f.options().sortImports !== null) {
    giveUp(self);
    return;
  }
  emitterToken(self, "import ");
  tokenIf(self, node.has(TYPE_ONLY), "type ");
  if (node.a !== NONE) {
    sourceOf(self, node.a);
    if (node.b !== NONE || emitterNode(self, node.c).len > 0) keyword(self, ",");
  }
  if (node.b !== NONE) {
    emitterToken(self, "* as ");
    sourceOf(self, node.b);
  } else if (node.c !== NONE && (node.a === NONE || emitterNode(self, node.c).len > 0)) {
    specifiers(self, node.c, node.a === NONE);
  }
  tokenIf(self, node.op !== T.Str, " from ");
  sourceAndSemicolon(self, node.d);
}

export function exportNamedDeclaration(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  emitterToken(self, "export ");
  tokenIf(self, node.has(TYPE_ONLY), "type ");
  specifiers(self, node.c, true);
  if (node.d === NONE) {
    semicolon(self);
    return;
  }
  space(self);
  keyword(self, "from");
  sourceAndSemicolon(self, node.d);
}

export function exportAllDeclaration(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  keyword(self, "export");
  tokenIf(self, node.has(TYPE_ONLY), "type ");
  keyword(self, "*");
  if (node.a !== NONE) {
    keyword(self, "as");
    sourceOf(self, node.a);
    space(self);
  }
  keyword(self, "from");
  sourceAndSemicolon(self, node.d);
}

export function exportDefaultDeclaration(self: Pinned<Emitter>, id: u32): void {
  const value = emitterNode(self, id).a;
  emitterToken(self, "export default ");
  if (emitterNode(self, value).has(DECLARATION) || emitterKind(self, value) === K.Interface) {
    statement(self, value);
    return;
  }
  expr(self, value);
  semicolon(self);
}

export function exportedDeclaration(self: Pinned<Emitter>, id: u32): void {
  const declaration = emitterNode(self, id).a;
  keyword(self, "export");
  statement(self, declaration);
  if (emitterKind(self, declaration) === K.Var) semicolon(self);
}
