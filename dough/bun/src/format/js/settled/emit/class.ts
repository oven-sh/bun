"use on demand";
"use among threads";
import { trimAsciiEnd } from "../../../../../rust/buf.ts";
import { holdsFor } from "../../../../../rust/core.ts";
import { partitionPoint } from "../../../../../rust/vec.ts";
import { bitOf } from "dough";
import { LineMode } from "../../../ir/element.ts";
import { assignmentLike, emitterKey, memberModifiers } from "./assignment.ts";
import type { Emitter } from "./call.ts";
import { items } from "./comments.ts";
import { emitterString, expr } from "./expression.ts";
import { formalParameters, functionBody, groupedParametersAndReturnType, typeArguments, typeParameters } from "./function.ts";
import { emitterKind, emitterNode, giveUp, list, params as emitParams, semicolon, shortcut, slice, sourceText } from "./index.ts";
import { commaSeparatedNodes, hasEmptyLineBefore, methodPrefix } from "./object.ts";
import {
  blockIndent,
  boundary,
  emitterToken,
  group,
  groupId as sinkGroupId,
  groupIf,
  groupWith,
  hardLine,
  ifBreaks,
  indent,
  indentIf,
  indentIfGroupBreaks,
  indentedLineGroup,
  keyword as sinkKeyword,
  keywordIf,
  line,
  lineOf,
  softLineIndentOrSpace,
  sourceOf,
  space,
  tokenIf,
} from "./sink.ts";
import { blockContent } from "./statement.ts";
import { emitterTy, indexSignature, shouldHugUnion, signatures, unionType } from "./types.ts";
import { T } from "../lexer.ts";
import { ABSTRACT, ACCESSIBILITY, COMPUTED, CONST, DECLARE, K, NONE, type Node, OPTIONAL, OVERRIDE, READONLY, STAR } from "../tree.ts";
import { sourceTextHasLineTerminatorAfter, sourceTextLinesAfter } from "../../source-text.ts";
import { FormatTrailingCommas } from "../../../options.ts";

function isBareQualifiedName(self: Pinned<Emitter>, ty: u32): boolean {
  const node = emitterNode(self, ty);
  return node.b === NONE && emitterKind(self, node.a) === K.QualifiedName;
}

function heritageTypes(self: Pinned<Emitter>, types: Lasting<u32[]>): void {
  for (let i = 0; i < types.length; i++) {
    const ty = types[i];
    if (i > 0) {
      emitterToken(self, ",");
      line(self);
    }
    if (emitterKind(self, emitterNode(self, emitterNode(self, ty).a).a) === K.QualifiedName) {
      giveUp(self);
      return;
    }
    emitterTy(self, ty);
  }
}

/** `implements A, B` of a class, `extends A, B` of an interface */
function heritageClause(self: Pinned<Emitter>, keyword: string, types: Lasting<u32[]>, hasMultiple: boolean, isGrouped: boolean): void {
  if (types.length === 0) return;
  if (hasMultiple) {
    line(self);
    emitterToken(self, keyword);
    group(self, e => {
      softLineIndentOrSpace(e, e2 => {
        heritageTypes(e2, types);
      });
    });
    return;
  }
  if (isGrouped) line(self);
  else space(self);
  groupIf(self, isGrouped, e => {
    sinkKeyword(e, keyword);
    heritageTypes(e, types);
  });
}

/** With a line after each of them. */
export function decorators(self: Pinned<Emitter>, id: u32, keepsEmptyLines: boolean): void {
  const all = list(self, id);
  for (let i = 0; i < all.length; i++) {
    const e = all[i];
    const before = trimAsciiEnd(slice(self, 0, (emitterNode(self, e).start - 1) >>> 0)).length;
    if (i > 0 && keepsEmptyLines && sourceTextLinesAfter(sourceText(self), before >>> 0) > 1) lineOf(self, LineMode.Empty);
    emitterToken(self, "@");
    expr(self, e);
    line(self);
  }
}

export function isLineBreakAfterDecorator(self: Pinned<Emitter>, id: u32): boolean {
  return list(self, id).some(x => sourceTextHasLineTerminatorAfter(sourceText(self), emitterNode(self, x).end));
}

export function memberDecorators(self: Pinned<Emitter>, member: Node): void {
  if (member.d !== NONE) {
    const shouldExpand = isLineBreakAfterDecorator(self, member.d);
    groupWith(self, shouldExpand, null, e => {
      decorators(e, member.d, e.isOxfmt);
    });
  }
}

export function emitterClass(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const extends_ = emitterNode(self, node.c);
  const implements_ = self.tree.listOf(node);
  const parent = emitterNode(self, node.parent);
  if (node.c !== NONE && parent.kind === K.Assign) {
    giveUp(self);
    return;
  }
  keywordIf(self, node.has(DECLARE), "declare");
  keywordIf(self, node.has(ABSTRACT), "abstract");
  emitterToken(self, "class");
  const hasMultiple = bitOf(node.c !== NONE) + implements_.length > 1;
  let holds = hasMultiple;
  if (!holds) {
    if (node.c === NONE && implements_.length === 1) {
      const ty = implements_[0];
      holds = isBareQualifiedName(self, ty);
    } else if (node.c === NONE) {
      holds = false;
    } else {
      holds = extends_.b === NONE && holdsFor(emitterKind(self, extends_.a), kind2 => kind2 === K.Dot || kind2 === K.Index);
    }
  }
  const isGrouped = holds;
  const heritage = (e: Pinned<Emitter>): void => {
    if (node.c !== NONE) {
      if (isGrouped) line(e);
      else space(e);
      groupIf(e, isGrouped, e2 => {
        sinkKeyword(e2, "extends");
        expr(e2, extends_.a);
        typeArguments(e2, extends_.b);
      });
    }
    heritageClause(e, "implements", implements_, hasMultiple, isGrouped);
  };
  if (isGrouped) {
    const groupId = sinkGroupId(self);
    groupWith(self, false, groupId, e => {
      if (node.a !== NONE) {
        space(e);
        sourceOf(e, node.a);
      }
      typeParameters(e, node.b, null);
      indent(e, heritage);
    });
    if (emitterNode(self, node.d).len > 0) ifBreaks(self, groupId, hardLine);
  } else {
    if (node.a !== NONE) {
      space(self);
      sourceOf(self, node.a);
    }
    typeParameters(self, node.b, null);
    heritage(self);
  }
  space(self);
  classBody(self, node.d);
}

function classBody(self: Pinned<Emitter>, id: u32): void {
  emitterToken(self, "{");
  if (emitterNode(self, id).len === 0) {
    blockContent(self, id);
  } else {
    blockIndent(self, e => {
      items(
        e,
        id,
        emitterNode(e, id).start,
        (e2, given, next, comment) => {
          if (hasEmptyLineBefore(e2, next, comment)) {
            lineOf(e2, LineMode.Empty);
            return;
          }
          hardLine(e2);
        },
        (e, member) => {
          shortcut(e, member, e2 => {
            classMember(e2, member);
          });
        },
        (given, given2, given3) => {},
      );
    });
  }
  emitterToken(self, "}");
}

function classMember(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  switch (node.kind) {
    case K.Field:
      assignmentLike(self, id);
      if (!self.hasSemicolons && fieldMayNeedSemicolon(self, node)) giveUp(self);
      semicolon(self);
      return;
    case K.Method:
      memberDecorators(self, node);
      memberModifiers(self, node);
      methodPrefix(self, node);
      emitterKey(self, id);
      tokenIf(self, node.has(OPTIONAL), "?");
      groupedParametersWithReturnTypeForMethod(self, node.b);
      if (emitterNode(self, node.b).d === NONE) {
        semicolon(self);
        return;
      }
      functionBody(self, node.b);
      return;
    case K.StaticBlock:
      sinkKeyword(self, "static");
      emitterToken(self, "{");
      blockContent(self, node.a);
      emitterToken(self, "}");
      return;
    default:
      indexSignature(self, id);
      semicolon(self);
      return;
  }
}

function fieldMayNeedSemicolon(self: Pinned<Emitter>, field: Node): boolean {
  const members = list(self, field.parent);
  const after = partitionPoint(members, 0, members.length, given => emitterNode(self, given).start <= field.start);
  const next = emitterNode(self, after < members.length ? members[after] : NONE);
  const op = emitterNode(self, field.a).op;
  const holds =
    op === T.Static ||
    op === T.Get ||
    op === T.Set ||
    next.kind === K.IndexSignature ||
    next.has(COMPUTED) ||
    holdsFor(emitterNode(self, next.a).op, op => op === T.In || op === T.Instanceof);
  return holds || ((next.kind as K) === K.Method && emitterNode(self, next.b).has(STAR));
}

export function groupedParametersWithReturnTypeForMethod(self: Pinned<Emitter>, function_: u32): void {
  typeParameters(self, emitterNode(self, function_).b, null);
  const params = emitParams(self, function_);
  const modifiers = ACCESSIBILITY | OVERRIDE | READONLY;
  if (params.length > 1 && params.some(x => emitterNode(self, x).has(modifiers))) {
    group(self, e => {
      groupWith(e, true, null, e2 => {
        formalParameters(e2, function_);
      });
    });
    return;
  }
  groupedParametersAndReturnType(self, function_);
}

export function interfaceDeclaration(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const extends_ = self.tree.listOf(node);
  let isGrouped: boolean;
  if (extends_.length === 0) {
    isGrouped = false;
  } else if (extends_.length === 1) {
    const ty = extends_[0];
    isGrouped = isBareQualifiedName(self, ty);
  } else {
    isGrouped = true;
  }
  const isGrouped2 = isGrouped;
  group(self, e => {
    tokenIf(e, node.has(DECLARE), "declare ");
    sinkKeyword(e, "interface");
    groupIf(e, isGrouped2, e2 => {
      sourceOf(e2, node.a);
      typeParameters(e2, node.b, null);
      indentIf(e2, isGrouped2, e => {
        heritageClause(e, "extends", extends_, extends_.length > 1, isGrouped2);
      });
    });
    space(e);
    emitterToken(e, "{");
    if (emitterNode(e, node.c).len === 0) {
      blockContent(e, node.c);
    } else {
      blockIndent(e, e2 => {
        signatures(e2, node.c);
      });
    }
    emitterToken(e, "}");
  });
}

export function typeAliasDeclaration(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const ty = emitterNode(self, node.c);
  const kind = ty.kind;
  let breaksAfterOperator: boolean;
  if (kind === K.Union) {
    breaksAfterOperator = !self.isOxfmt && !shouldHugUnion(self, node.c);
  } else if (kind === K.Conditional) {
    const node2 = emitterNode(self, ty.a);
    const holds =
      (node2.b !== NONE && (node2.kind === K.TypeRef || ((node2.kind as K) === K.FnType && node2.op !== T.New))) ||
      holdsFor(
        emitterNode(self, ty.b),
        node2 => node2.b !== NONE && (node2.kind === K.TypeRef || ((node2.kind as K) === K.FnType && node2.op !== T.New)),
      );
    breaksAfterOperator = holds;
  } else {
    breaksAfterOperator = false;
  }
  const breaksAfterOperator2 = breaksAfterOperator;
  const params = list(self, node.b);
  const breaksLeftSide =
    !breaksAfterOperator2 && params.length > 1 && params.some(x => emitterNode(self, x).b !== NONE || emitterNode(self, x).c !== NONE);
  group(self, e => {
    groupIf(e, !breaksLeftSide, e2 => {
      tokenIf(e2, node.has(DECLARE), "declare ");
      emitterToken(e2, "type ");
      sourceOf(e2, node.a);
      typeParameters(e2, node.b, null);
    });
    space(e);
    emitterToken(e, "=");
    if (breaksAfterOperator2) {
      group(e, e2 => {
        softLineIndentOrSpace(e2, e => {
          if (ty.kind === K.Union) {
            shortcut(e, node.c, e2 => {
              unionType(e2, node.c, true);
            });
            return;
          }
          emitterTy(e, node.c);
        });
      });
      return;
    }
    if (breaksLeftSide) {
      space(e);
      group(e, e2 => {
        emitterTy(e2, node.c);
      });
      return;
    }
    if (e.isOxfmt && ty.kind === K.Union) {
      space(e);
      emitterTy(e, node.c);
      return;
    }
    const groupId = sinkGroupId(e);
    indentedLineGroup(e, groupId);
    boundary(e);
    indentIfGroupBreaks(e, groupId, e2 => {
      emitterTy(e2, node.c);
    });
  });
  semicolon(self);
}

export function enumDeclaration(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  if (node.len === 0) {
    giveUp(self);
    return;
  }
  tokenIf(self, node.has(DECLARE), "declare ");
  tokenIf(self, node.has(CONST), "const ");
  sinkKeyword(self, "enum");
  sourceOf(self, node.a);
  space(self);
  emitterToken(self, "{");
  blockIndent(self, e => {
    commaSeparatedNodes(e, id, FormatTrailingCommas.ES5, (e2, member) => {
      emitterKey(e2, member);
      if (emitterNode(e2, member).b !== NONE) {
        space(e2);
        sinkKeyword(e2, "=");
        expr(e2, emitterNode(e2, member).b);
        return;
      }
    });
  });
  emitterToken(self, "}");
}

export function moduleDeclaration(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  tokenIf(self, node.has(DECLARE), "declare ");
  const op = node.op;
  if (op === T.Global) {
    emitterToken(self, "global");
  } else if (op === T.Module) {
    sinkKeyword(self, "module");
    emitterString(self, node.a);
  } else {
    sinkKeyword(self, "namespace");
    sourceOf(self, node.a);
  }
  space(self);
  emitterToken(self, "{");
  blockContent(self, node.b);
  emitterToken(self, "}");
}
