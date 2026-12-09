"use on demand";
"use among threads";
import { trimAsciiEnd, trimAsciiStart } from "../../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../../../rust/bytes.ts";
import { holdsFor } from "../../../../../rust/core.ts";
import { ch, letters } from "dough";
import { containsChar, indexOfAny } from "../../../../bun-core/string/immutable.ts";
import { LineMode } from "../../../ir/element.ts";
import { assignmentLike } from "./assignment.ts";
import type { Emitter } from "./call.ts";
import { decorators, emitterClass, enumDeclaration, interfaceDeclaration, moduleDeclaration, typeAliasDeclaration } from "./class.ts";
import { commentsBetween, commentsLeading, hasLineBreakAfter, items, leadingCommentsOf } from "./comments.ts";
import { expr, exprWithoutShortcut } from "./expression.ts";
import { FunctionOptions, emitterFunction } from "./function.ts";
import { Hole, emitterKind, emitterNode, emitterTextOf, giveUp, isNextLineEmpty, list, semicolon, shortcut, slice } from "./index.ts";
import {
  exportAllDeclaration,
  exportDefaultDeclaration,
  exportNamedDeclaration,
  exportedDeclaration,
  importDeclaration,
} from "./module.ts";
import { pattern } from "./object.ts";
import { needsParentheses } from "./parentheses.ts";
import {
  blockIndent,
  emitterToken,
  expandParent,
  group,
  groupIf,
  hardLine,
  indent,
  keyword,
  keywordIf,
  line,
  lineOf,
  softBlockIndent,
  softLineIndentOrSpace,
  source,
  sourceOf,
  space,
  tokenIfBreaks,
} from "./sink.ts";
import { typeAnnotation } from "./types.ts";
import { writePlaceholder } from "../index.ts";
import { T } from "../lexer.ts";
import { ASYNC, COMMENT, DECLARE, K, NONE, PARENS, UNSURE } from "../tree.ts";
import { isSafeToRecurse } from "../../../../model/core/util.ts";

export function statement(self: Pinned<Emitter>, id: u32): void {
  if (!isSafeToRecurse(self.stack)) {
    giveUp(self);
    return;
  }
  const node = emitterNode(self, id);
  switch (node.kind) {
    case K.ExprStmt:
      expressionStatement(self, id);
      return;
    case K.Var:
      variableDeclaration(self, id);
      return;
    case K.Return:
      returnOrThrow(self, "return", node.a);
      return;
    case K.If:
      ifStatement(self, id);
      return;
    case K.Fn:
      emitterFunction(self, id, FunctionOptions.default());
      return;
    case K.Class:
      emitterClass(self, id);
      return;
    case K.Throw:
      returnOrThrow(self, "throw", node.a);
      return;
    case K.Block:
      block(self, id);
      return;
    case K.Directive:
      directive(self, node.a);
      return;
    case K.Empty:
      emitterToken(self, ";");
      return;
    case K.Break:
    case K.Continue:
    case K.Debugger: {
      const nodeKind = node.kind as K;
      emitterToken(self, nodeKind === K.Break ? "break" : nodeKind === K.Continue ? "continue" : "debugger");
      if (node.a !== NONE) {
        space(self);
        sourceOf(self, node.a);
      }
      semicolon(self);
      return;
    }
    case K.Labeled:
      sourceOf(self, node.a);
      keyword(self, ":");
      statement(self, node.b);
      return;
    case K.Decorated:
      expandParent(self);
      decorators(self, node.a, false);
      if (emitterKind(self, node.b) !== K.Class) hardLine(self);
      statement(self, node.b);
      return;
    case K.For:
      forStatement(self, id);
      return;
    case K.ForIn:
    case K.ForOf:
      group(self, e => {
        keyword(e, "for");
        keywordIf(e, node.has(ASYNC), "await");
        emitterToken(e, "(");
        forHead(e, node.a);
        space(e);
        keyword(e, node.kind === K.ForIn ? "in" : "of");
        expr(e, node.b);
        emitterToken(e, ")");
        statementBody(e, node.c, false);
      });
      return;
    case K.While:
      group(self, e => {
        keyword(e, "while");
        emitterToken(e, "(");
        condition(e, node.a);
        emitterToken(e, ")");
        statementBody(e, node.b, false);
      });
      return;
    case K.DoWhile:
      group(self, e => {
        emitterToken(e, "do");
        statementBody(e, node.a, false);
      });
      if (emitterKind(self, node.a) === K.Block) space(self);
      else hardLine(self);
      keyword(self, "while");
      emitterToken(self, "(");
      condition(self, node.b);
      emitterToken(self, ")");
      semicolon(self);
      return;
    case K.Switch:
      switchStatement(self, id);
      return;
    case K.Try:
      tryStatement(self, id);
      return;
    case K.Import:
      importDeclaration(self, id);
      return;
    case K.ExportNamed:
      exportNamedDeclaration(self, id);
      return;
    case K.ExportAll:
      exportAllDeclaration(self, id);
      return;
    case K.ExportDefault:
      exportDefaultDeclaration(self, id);
      return;
    case K.Export:
      exportedDeclaration(self, id);
      return;
    case K.TypeAlias:
      typeAliasDeclaration(self, id);
      return;
    case K.Interface:
      interfaceDeclaration(self, id);
      return;
    case K.Enum:
      enumDeclaration(self, id);
      return;
    case K.Module:
      moduleDeclaration(self, id);
      return;
    default:
      giveUp(self);
      return;
  }
}

function directive(self: Pinned<Emitter>, string_: u32): void {
  const text = emitterTextOf(self, string_);
  const to = Math.max(text.length - 1, 0);
  const content: Bytes = 1 <= to && to <= text.length ? cut(text, 1, to) : NOTHING;
  if (!(text.length > 0 && text[0] === self.quote) && indexOfAny(content, letters("\"'")) === null) {
    giveUp(self);
    return;
  }
  sourceOf(self, string_);
  semicolon(self);
}

function expressionStatement(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  if (!self.hasSemicolons) {
    const at = node.start;
    const first = at < self.src.length ? self.src[at] : null;
    const needsSemicolon =
      emitterKind(self, node.a) === K.Arrow ||
      (first !== null && (first === 40 || first === 91 || first === 96 || first === 43 || first === 45 || first === 47 || first === 60));
    if (needsSemicolon || hasParenthesesOnLeftEdge(self, node.a)) {
      giveUp(self);
      return;
    }
  }
  expr(self, node.a);
  semicolon(self);
}

/** Counts those that an operand in a chain like `a | b | c` would have if it were printed on its own. */
function hasParenthesesOnLeftEdge(self: Pinned<Emitter>, id: u32): boolean {
  while (id !== NONE) {
    if (needsParentheses(self, id)) return true;
    const node = emitterNode(self, id);
    const kind = node.kind;
    if (kind === K.Seq) {
      const all = self.tree.listOf(node);
      id = all.length > 0 ? all[0] : NONE;
    } else if (kind === K.Fn || kind === K.Class) {
      id = NONE;
    } else {
      id = node.a;
    }
  }
  return false;
}

function returnOrThrow(self: Pinned<Emitter>, keyword: string, argument: u32): void {
  emitterToken(self, keyword);
  if (argument !== NONE) {
    space(self);
    const comments = commentsLeading(self, emitterNode(self, emitterNode(self, argument).parent), argument);
    const argumentKind = emitterKind(self, argument);
    matched: {
      switch (argumentKind) {
        case K.Jsx:
          expr(self, argument);
          break matched;
        case K.Seq:
        case K.Assign:
          if (comments.length !== 0) {
            giveUp(self);
            break matched;
          }
          break;
      }
      if (hasLineBreakAfter(self, comments)) {
        emitterToken(self, "(");
        blockIndent(self, e => {
          leadingCommentsOf(e, argument, comments);
          expr(e, argument);
        });
        emitterToken(self, ")");
        break matched;
      }
      switch (argumentKind) {
        case K.Binary:
        case K.Logical:
          inParenthesesIfBreaks(self, argument);
          break matched;
      }
      expr(self, argument);
    }
  }
  semicolon(self);
}

export function inParenthesesIfBreaks(self: Pinned<Emitter>, argument: u32): void {
  group(self, e => {
    tokenIfBreaks(e, "(");
    softBlockIndent(e, e2 => {
      expr(e2, argument);
    });
    tokenIfBreaks(e, ")");
  });
}

function condition(self: Pinned<Emitter>, test: u32): void {
  const comments = commentsLeading(self, emitterNode(self, emitterNode(self, test).parent), test);
  if (comments.length !== 0 && emitterKind(self, test) !== K.Jsx) {
    group(self, e => {
      softBlockIndent(e, e2 => {
        leadingCommentsOf(e2, test, comments);
        exprWithoutShortcut(e2, test);
      });
    });
    return;
  }
  const node = emitterNode(self, test);
  if (node.kind === K.Unary && node.op === T.Bang) {
    const id = node.a;
    const idNode = emitterNode(self, id);
    if (emitterKind(self, idNode.kind === K.Unary && idNode.op === T.Bang ? idNode.a : id) === K.Logical && !self.isOxfmt) {
      expr(self, test);
      return;
    }
  }
  groupedCondition(self, test);
}

function groupedCondition(self: Pinned<Emitter>, test: u32): void {
  if (emitterNode(self, test).has(PARENS) || holdsFor(emitterKind(self, test), kind2 => kind2 === K.Ident || kind2 === K.Assign)) {
    group(self, e => {
      softBlockIndent(e, e2 => {
        expr(e2, test);
      });
    });
    return;
  }
  self.flat.hasGroup = true;
  shortcut(self, test, e => {
    group(e, e2 => {
      softBlockIndent(e2, e => {
        exprWithoutShortcut(e, test);
      });
    });
  });
}

function statementBody(self: Pinned<Emitter>, body: u32, forceSpace: boolean): void {
  const bodyKind = emitterKind(self, body);
  if (bodyKind === K.Empty) {
    emitterToken(self, ";");
    return;
  }
  if (bodyKind === K.Block) {
    space(self);
    block(self, body);
    return;
  }
  if (forceSpace) {
    space(self);
    statement(self, body);
    return;
  }
  softLineIndentOrSpace(self, e => {
    shortcut(e, body, e2 => {
      statement(e2, body);
    });
  });
}

function ifStatement(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  group(self, e => {
    emitterToken(e, "if (");
    condition(e, node.a);
    emitterToken(e, ")");
    statementBody(e, node.b, false);
  });
  if (node.c === NONE) return;
  if (emitterKind(self, node.b) === K.Block) space(self);
  else hardLine(self);
  emitterToken(self, "else");
  group(self, e => {
    statementBody(e, node.c, emitterKind(e, node.c) === K.If);
  });
}

function forHead(self: Pinned<Emitter>, id: u32): void {
  const idKind = emitterKind(self, id);
  if (idKind === K.None) return;
  if (idKind === K.Var) {
    shortcut(self, id, e => {
      variableDeclaration(e, id);
    });
    return;
  }
  expr(self, id);
}

function forStatement(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  group(self, e => {
    keyword(e, "for");
    if (node.a === NONE && node.b === NONE && node.c === NONE) {
      emitterToken(e, "(;;)");
    } else {
      emitterToken(e, "(");
      group(e, e2 => {
        softBlockIndent(e2, e => {
          forHead(e, node.a);
          emitterToken(e, ";");
          line(e);
          forHead(e, node.b);
          emitterToken(e, ";");
          if (node.c !== NONE) {
            line(e);
            expr(e, node.c);
            return;
          }
        });
      });
      emitterToken(e, ")");
    }
    statementBody(e, node.d, false);
  });
}

/** `owner` has braces around a list of statements, or it's a `case` that has statements. */
export function holeOf(self: Pinned<Emitter>, owner: u32): Hole {
  const node = emitterNode(self, owner);
  if (node.kind === K.Case) {
    const headEnd = node.a === NONE ? node.start : emitterNode(self, node.a).end;
    const all = list(self, owner);
    const first = all.length > 0 ? emitterNode(self, all[0]).start : node.end;
    const comments = commentsBetween(self, headEnd, first);
    const start = comments.length > 0 ? comments[0].start : first;
    return new Hole(start, node.end, owner);
  }
  const content = slice(self, (node.start + 1) >>> 0, (node.end - 1) >>> 0);
  const start = (((node.end - 1) >>> 0) - (trimAsciiStart(content).length >>> 0)) >>> 0;
  const end = (((node.start + 1) >>> 0) + (trimAsciiEnd(content).length >>> 0)) >>> 0;
  return new Hole(start, end, owner);
}

function emitterHole(self: Pinned<Emitter>, owner: u32): void {
  "use inline";
  const hole = holeOf(self, owner);
  self.holes.push(hole);
  if (self.flat.isOn) {
    source(self, hole.start, hole.end);
    return;
  }
  writePlaceholder(self.f);
}

/** Writes what's between the braces of `id`. Returns false if that's nothing. */
export function blockContent(self: Pinned<Emitter>, id: u32): boolean {
  const node = emitterNode(self, id);
  if (node.len === 0 && !node.has(COMMENT)) return false;
  blockIndent(self, e => {
    emitterHole(e, id);
  });
  return true;
}

function block(self: Pinned<Emitter>, id: u32): void {
  emitterToken(self, "{");
  if (!blockContent(self, id)) {
    const parent = emitterNode(self, emitterNode(self, id).parent);
    const kind = parent.kind;
    let collapses: boolean;
    switch (kind) {
      case K.None:
        giveUp(self);
        return;
      case K.For:
      case K.While:
      case K.DoWhile:
        collapses = true;
        break;
      case K.Catch:
        collapses = emitterNode(self, parent.parent).c === NONE;
        break;
      case K.Body:
        collapses = self.isOxfmt;
        break;
      default:
        collapses = false;
    }
    if (!collapses) hardLine(self);
  }
  emitterToken(self, "}");
}

function switchStatement(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  keyword(self, "switch");
  emitterToken(self, "(");
  groupedCondition(self, node.a);
  emitterToken(self, ")");
  space(self);
  emitterToken(self, "{");
  if (node.len === 0) {
    giveUp(self);
    return;
  }
  blockIndent(self, e => {
    items(
      e,
      id,
      emitterNode(e, node.a).end,
      (e2, previous, given, given2) => {
        if (isNextLineEmpty(e2, emitterNode(e2, previous).end)) {
          lineOf(e2, LineMode.Empty);
          return;
        }
        hardLine(e2);
      },
      switchCase,
      (given, given2, given3) => {},
    );
  });
  emitterToken(self, "}");
}

function switchCase(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  if (node.a === NONE) {
    emitterToken(self, "default:");
  } else {
    const test = node.a;
    keyword(self, "case");
    expr(self, test);
    emitterToken(self, ":");
  }
  const idList = list(self, id);
  if (idList.length === 0) return;
  if (idList.length === 1) {
    const id = idList[0];
    if (emitterKind(self, id) === K.Block) {
      if (emitterNode(self, id).has(UNSURE)) {
        giveUp(self);
        return;
      }
      space(self);
      block(self, id);
      return;
    }
  }
  indent(self, e => {
    hardLine(e);
    if (e.flat.matches) {
      emitterHole(e, id);
      return;
    }
  });
}

function tryStatement(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  keyword(self, "try");
  block(self, node.a);
  if (node.b !== NONE) {
    const handler = emitterNode(self, node.b);
    space(self);
    keyword(self, "catch");
    if (handler.a !== NONE) {
      emitterToken(self, "(");
      pattern(self, emitterNode(self, handler.a).a);
      typeAnnotation(self, emitterNode(self, handler.a).b);
      emitterToken(self, ")");
      space(self);
    }
    block(self, handler.b);
  }
  if (node.c !== NONE) {
    space(self);
    keyword(self, "finally");
    block(self, node.c);
  }
}

function variableDeclaration(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const parent = emitterNode(self, node.parent);
  const kind = parent.kind;
  const isInLoop = kind === K.For || kind === K.ForIn || kind === K.ForOf;
  const isInHead = isInLoop && parent.a === id;
  const isParentForLoop = isInHead || (isInLoop && self.isOxfmt);
  keywordIf(self, node.has(DECLARE), "declare");
  const declarators = self.tree.listOf(node);
  const hasAnyValue = declarators.some(x => emitterNode(self, x).c !== NONE);
  const isSimple = declarators.length === 1 && hasAnyValue && !node.has(COMMENT);
  const first = declarators.length > 0 ? emitterNode(self, declarators[0]).start : node.start;
  if (declarators.length > 1 && containsChar(slice(self, node.start, first), ch("/"))) {
    giveUp(self);
    return;
  }
  groupIf(self, !isSimple, e => {
    const op = node.op;
    let x: string;
    switch (op) {
      case T.Const:
        x = "const ";
        break;
      case T.Let:
        x = "let ";
        break;
      case T.Using:
        x = "using ";
        break;
      case T.Await:
        x = "await using ";
        break;
      default:
        x = "var ";
    }
    emitterToken(e, x);
    if (declarators.length === 1) {
      const id = declarators[0];
      assignmentLike(e, id);
    } else {
      indent(e, e2 => {
        for (let i = 0; i < declarators.length; i++) {
          const declarator = declarators[i];
          if (i > 0) {
            emitterToken(e2, ",");
            if (!isParentForLoop && hasAnyValue) hardLine(e2);
            else line(e2);
          }
          shortcut(e2, declarator, e => {
            assignmentLike(e, declarator);
          });
        }
      });
    }
    if (!isInHead && parent.kind !== K.Export) {
      semicolon(e);
      return;
    }
  });
}
