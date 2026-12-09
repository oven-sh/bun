"use on demand";
"use among threads";
import { holdsFor, unreachable } from "../../../../../rust/core.ts";
import { type GroupId, GroupMode, LineMode } from "../../../ir/element.ts";
import { assignmentLike, emitterKey } from "./assignment.ts";
import type { Emitter } from "./call.ts";
import { groupedParametersWithReturnTypeForMethod } from "./class.ts";
import { danglingComments, items } from "./comments.ts";
import { expr } from "./expression.ts";
import { functionBody, isFunctionNode, shouldHugFunctionParameters } from "./function.ts";
import {
  emitterKind,
  emitterNode,
  exactly,
  giveUp,
  hasBracketSpacing,
  hasNewline,
  list,
  preservesExpandedObjects,
  shortcut,
  sourceText,
  span,
  trailingComma,
} from "./index.ts";
import {
  emitterToken,
  endFill,
  endGroup,
  entry,
  group,
  groupId as sinkGroupId,
  groupWith,
  ifBreaks,
  isFlat,
  keyword,
  keywordIf,
  line,
  lineOf,
  notFlat,
  softBlockIndent,
  softBlockIndentWithSpace,
  source,
  sourceOf,
  space,
  startFill,
  startGroupOf,
  tokenIf,
} from "./sink.ts";
import { signatures } from "./types.ts";
import { T } from "../lexer.ts";
import { ASYNC, COMMENT, K, MULTILINE, NONE, type Node, REST, STAR, TARGET } from "../tree.ts";
import { sourceTextGetLinesBefore } from "../../source-text.ts";
import { isLineAfterElementEmpty } from "../../utils/array.ts";
import { FormatTrailingCommas, trailingCommasIsNone } from "../../../options.ts";
import type { Span } from "../../../../lint/span.ts";
import { isSafeToRecurse } from "../../../../model/core/util.ts";

/** `join_nodes_with_soft_line().entries_with_trailing_separator(.., ",", ..)` */
export function commaSeparatedNodes(
  self: Pinned<Emitter>,
  owner: u32,
  trailingComma2: FormatTrailingCommas | null,
  emitter: (a: Pinned<Emitter>, b: u32) => void,
): void {
  items(
    self,
    owner,
    emitterNode(self, owner).start,
    (e, given, next, comment) => {
      if (hasEmptyLineBefore(e, next, comment)) {
        lineOf(e, LineMode.Empty);
        return;
      }
      line(e);
    },
    emitter,
    (e, given, isLast) => {
      if (!isLast) {
        emitterToken(e, ",");
        return;
      }
      if (isLast && trailingComma2 !== null) {
        trailingComma(e, trailingComma2);
        return;
      }
    },
  );
}

/** The same, without empty lines. */
export function commaSeparated(
  self: Pinned<Emitter>,
  owner: u32,
  trailingComma2: FormatTrailingCommas | null,
  emitter: (a: Pinned<Emitter>, b: u32) => void,
): void {
  items(
    self,
    owner,
    emitterNode(self, owner).start,
    (e, given, given2, given3) => {
      line(e);
    },
    emitter,
    (e, given, isLast) => {
      if (!isLast) {
        emitterToken(e, ",");
        return;
      }
      if (isLast && trailingComma2 !== null) {
        trailingComma(e, trailingComma2);
        return;
      }
    },
  );
}

export function hasEmptyLineBefore(self: Pinned<Emitter>, id: u32, firstComment: Span | null): boolean {
  "use inline";
  return !isFlat(self) && sourceTextGetLinesBefore(sourceText(self), span(self, id), firstComment, !self.isOxfmt) > 1;
}

/** An object literal or a type literal. */
export function objectLike(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  emitterToken(self, "{");
  const all = self.tree.listOf(node);
  if (all.length === 0 && node.has(COMMENT) && node.kind === K.TypeLiteral && shouldHugTypeLiteral(self, id)) {
    giveUp(self);
  } else if (all.length === 0) {
    danglingComments(self, id);
  } else {
    if (all.length === 0) unreachable();
    const first = all[0];
    if (node.kind === K.TypeLiteral && shouldHugTypeLiteral(self, id)) {
      softBlockIndentWithSpace(self, hasBracketSpacing(self), e => {
        if (node.kind === K.Object) {
          const comma = FormatTrailingCommas.ES5 as FormatTrailingCommas | null;
          commaSeparatedNodes(e, id, comma, emitterProperty);
          return;
        }
        signatures(e, id);
      });
    } else {
      const mode = !preservesExpandedObjects(self)
        ? GroupMode.Flat
        : node.has(MULTILINE) && hasNewline(self, node.start, emitterNode(self, first).start)
          ? GroupMode.Expand
          : GroupMode.StaysExpanded;
      startGroupOf(self, mode, null);
      softBlockIndentWithSpace(self, hasBracketSpacing(self), e => {
        if (node.kind === K.Object) {
          const comma = FormatTrailingCommas.ES5 as FormatTrailingCommas | null;
          commaSeparatedNodes(e, id, comma, emitterProperty);
          return;
        }
        signatures(e, id);
      });
      endGroup(self);
    }
  }
  emitterToken(self, "}");
}

export function shouldHugTypeLiteral(self: Pinned<Emitter>, id: u32): boolean {
  const param = emitterNode(self, emitterNode(self, id).parent);
  if (param.kind !== K.Param || param.c !== NONE || param.has(REST)) return false;
  const params = emitterNode(self, param.parent);
  return (
    params.kind === K.Params &&
    (emitterKind(self, param.a) !== K.This || isFunctionNode(self, params.parent)) &&
    shouldHugFunctionParameters(self, params.parent, false)
  );
}

function emitterProperty(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const { kind: x, op: x2 } = node;
  if (x === K.Spread) {
    emitterToken(self, "...");
    expr(self, node.a);
    return;
  }
  if (x2 === T.Ident) {
    sourceOf(self, node.a);
    if (node.b !== NONE) {
      space(self);
      keyword(self, "=");
      expr(self, node.b);
      return;
    }
    return;
  }
  if (x2 === T.Colon) {
    shortcut(self, id, e => {
      assignmentLike(e, id);
    });
    return;
  }
  methodPrefix(self, node);
  emitterKey(self, id);
  groupedParametersWithReturnTypeForMethod(self, node.b);
  functionBody(self, node.b);
}

export function methodPrefix(self: Pinned<Emitter>, node: Node): void {
  const function_ = emitterNode(self, node.b);
  keywordIf(self, node.op === T.Get, "get");
  keywordIf(self, node.op === T.Set, "set");
  tokenIf(self, function_.has(ASYNC), "async ");
  tokenIf(self, function_.has(STAR), "*");
}

export function pattern(self: Pinned<Emitter>, id: u32): void {
  const idKind = emitterKind(self, id);
  if (idKind === K.Ident || idKind === K.This) {
    sourceOf(self, id);
    return;
  }
  shortcut(self, id, e => {
    patternWithoutShortcut(e, id);
  });
}

export function patternWithoutShortcut(self: Pinned<Emitter>, id: u32): void {
  if (!isSafeToRecurse(self.stack)) {
    giveUp(self);
    return;
  }
  const node = emitterNode(self, id);
  switch (node.kind) {
    case K.ObjectPattern:
      objectPattern(self, id);
      return;
    case K.ArrayPattern:
      arrayPattern(self, id);
      return;
    case K.AssignPattern:
      group(self, e => {
        pattern(e, node.a);
      });
      space(self);
      keyword(self, "=");
      expr(self, node.b);
      return;
    case K.Rest:
      emitterToken(self, "...");
      pattern(self, node.a);
      return;
    default:
      source(self, node.start, node.end);
      return;
  }
}

function bindingProperty(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const { kind: x, op: x2 } = node;
  if (x === K.PatternProp && x2 === T.Ident) {
    pattern(self, node.b);
    return;
  }
  if (x === K.PatternProp) {
    shortcut(self, id, e => {
      assignmentLike(e, id);
    });
    return;
  }
  if (x === K.Rest) {
    pattern(self, id);
    return;
  }
  emitterProperty(self, id);
}

/** An `ObjectPattern`, or an `Object` that's assigned to. */
export function objectPattern(self: Pinned<Emitter>, id: u32): void {
  if (!isSafeToRecurse(self.stack)) {
    giveUp(self);
    return;
  }
  const node = emitterNode(self, id);
  const properties = self.tree.listOf(node);
  emitterToken(self, "{");
  if (properties.length === 0) {
    emitterToken(self, "}");
    return;
  }
  const last = properties[properties.length - 1];
  const parent = emitterNode(self, node.parent);
  const parentKind = parent.kind;
  const kind2 = emitterKind(self, parent.parent);
  const function_ = parentKind === K.Param && kind2 === K.Params && !parent.has(REST) ? emitterNode(self, parent.parent).parent : NONE;
  const kind3 = parent.kind;
  let isExempt: boolean;
  switch (kind3) {
    case K.AssignPattern:
      isExempt = true;
      break;
    case K.Param:
      if (parent.has(REST)) {
        isExempt = false;
        break;
      }
      isExempt = function_ === NONE || parent.c !== NONE || emitterNode(self, function_).d !== NONE;
      break;
    default:
      isExempt = false;
  }
  let shouldBreak = !isExempt;
  if (shouldBreak) {
    let found: boolean = false;
    for (const property of properties) {
      const property2 = emitterNode(self, property);
      const value = emitterNode(self, emitterNode(self, property).b);
      if (property2.op === T.Colon) {
        const kind2 = value.kind;
        if (kind2 === K.ObjectPattern || kind2 === K.ArrayPattern || ((kind2 === K.Object || kind2 === K.Array) && value.has(TARGET))) {
          found = true;
          break;
        }
      }
    }
    shouldBreak = found;
  }
  const isInline = shouldBreak
    ? function_ !== NONE && shouldHugFunctionParameters(self, function_, false)
    : function_ !== NONE || parent.kind === K.Declarator || (parent.kind === K.Assign && !parent.has(TARGET));
  const lastKind = emitterKind(self, last);
  const comma: FormatTrailingCommas | null = !(lastKind === K.Rest || lastKind === K.Spread) ? FormatTrailingCommas.ES5 : null;
  const inner = (e: Pinned<Emitter>): void => {
    softBlockIndentWithSpace(e, hasBracketSpacing(e), e2 => {
      commaSeparatedNodes(e2, id, comma, bindingProperty);
    });
  };
  if (isInline) inner(self);
  else groupWith(self, shouldBreak, null, inner);
  emitterToken(self, "}");
}

/** An `ArrayPattern`, or an `Array` that's assigned to. */
export function arrayPattern(self: Pinned<Emitter>, id: u32): void {
  if (!isSafeToRecurse(self.stack)) {
    giveUp(self);
    return;
  }
  emitterToken(self, "[");
  if (emitterNode(self, id).len > 0) {
    group(self, e => {
      softBlockIndent(e, e2 => {
        arrayElements(e2, id);
      });
    });
  }
  emitterToken(self, "]");
}

export function array(self: Pinned<Emitter>, id: u32): void {
  const elements = list(self, id);
  emitterToken(self, "[");
  if (elements.length === 0) {
    danglingComments(self, id);
    emitterToken(self, "]");
    return;
  }
  const shouldBreak = self.tree.shouldBreakArray(elements);
  if (isFlat(self)) {
    groupWith(self, shouldBreak, null, e => {
      softBlockIndent(e, e2 => {
        arrayElements(e2, id);
      });
    });
    emitterToken(self, "]");
    return;
  }
  const groupId = sinkGroupId(self);
  groupWith(self, shouldBreak, groupId, e => {
    softBlockIndent(e, e2 => {
      const x = !isFlat(e2) && canConciselyPrintArray(e2, id);
      if (x && e2.flat.isOn) {
        notFlat(e2);
        return;
      }
      if (x) {
        filledArrayElements(e2, id, groupId);
        return;
      }
      arrayElements(e2, id);
    });
  });
  emitterToken(self, "]");
}

export function canConciselyPrintArray(self: Pinned<Emitter>, id: u32): boolean {
  const elements = list(self, id);
  let areNumbers = elements.length !== 0;
  if (areNumbers) {
    const found = elements.every(item => {
      const node = emitterNode(self, item);
      const kind = node.kind;
      return kind === K.Unary
        ? holdsFor(node.op, op => (op === T.Plus || op === T.Minus) && emitterKind(self, node.a) === K.Num)
        : (kind as K) === K.Num;
    });
    areNumbers = found;
  }
  if (areNumbers && emitterNode(self, id).has(COMMENT)) giveUp(self);
  return areNumbers;
}

function filledArrayElements(self: Pinned<Emitter>, id: u32, groupId: GroupId): void {
  const elements = list(self, id);
  const hasTrailingComma = !trailingCommasIsNone(self.f.options().trailingCommas);
  startFill(self);
  let previousEnd: u32 = 0;
  for (let i = 0; i < elements.length; i++) {
    const element = elements[i];
    if (i > 0) {
      entry(self, e => {
        if (isLineAfterElementEmpty(e.src, previousEnd)) {
          lineOf(e, LineMode.Empty);
          return;
        }
        line(e);
      });
    }
    entry(self, e => {
      exactly(e, e2 => {
        expr(e2, element);
      });
      if (i + 1 < elements.length) {
        emitterToken(e, ",");
        return;
      }
      if (hasTrailingComma) {
        ifBreaks(e, groupId, e2 => {
          emitterToken(e2, ",");
        });
        return;
      }
    });
    previousEnd = emitterNode(self, element).end;
  }
  endFill(self);
}

/** `writeArrayNode`, and the rest element after it. */
function arrayElements(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const isPattern = node.kind === K.ArrayPattern;
  const isTarget = node.has(TARGET);
  const firstHole = self.tree.listOf(node).find(item => emitterKind(self, item) === K.Hole) ?? null;
  if (firstHole !== null && node.has(MULTILINE | COMMENT)) {
    giveUp(self);
    return;
  }
  items(
    self,
    id,
    node.start,
    (e, previous, given, given2) => {
      const end = emitterNode(e, previous).end;
      const x = !isFlat(e) && isLineAfterElementEmpty(e.src, end);
      if (x && e.isOxfmt) {
        lineOf(e, LineMode.Empty);
        return;
      }
      if (x) {
        lineOf(e, LineMode.SoftOrSpaceEmpty);
        return;
      }
      line(e);
    },
    (e, element) => {
      if (emitterKind(e, element) === K.Hole) return;
      if (isPattern) {
        pattern(e, element);
        return;
      }
      expr(e, element);
    },
    (e, element, isLast) => {
      switch (emitterKind(e, element)) {
        case K.Hole:
          emitterToken(e, ",");
          return;
        case K.Rest:
          return;
        case K.Spread:
          if (isTarget) return;
          break;
      }
      if (isLast) {
        trailingComma(e, FormatTrailingCommas.ES5);
        return;
      }
      emitterToken(e, ",");
      return;
    },
  );
}
