"use on demand";
"use among threads";
import { holdsFor } from "../../../../../rust/core.ts";
import { GroupMode, LineMode } from "../../../ir/element.ts";
import { emitterKey } from "./assignment.ts";
import { conditionalLike } from "./binary.ts";
import type { Emitter } from "./call.ts";
import { commentsAfterUnionMember, hasCommentsAroundItems, items } from "./comments.ts";
import { emitterString, exprWithoutShortcut, templateLike } from "./expression.ts";
import { signature, typeArguments, typeParameter } from "./function.ts";
import { emitterKind, emitterNode, giveUp, hasBracketSpacing, list, preservesExpandedObjects, shortcut, sourceText } from "./index.ts";
import { commaSeparatedNodes, hasEmptyLineBefore, methodPrefix, objectLike, shouldHugTypeLiteral } from "./object.ts";
import { typeNeedsParentheses } from "./parentheses.ts";
import {
  align,
  emitterToken,
  endGroup,
  group,
  groupIf,
  ifBreaks,
  indent,
  indentIf,
  keyword,
  keywordIf,
  line,
  lineOf,
  softBlockIndent,
  softBlockIndentWithSpace,
  softLine,
  source,
  sourceOf,
  space,
  startGroupOf,
  tokenIf,
  tokenIfBreaks,
  tokenIfFits,
} from "./sink.ts";
import { T } from "../lexer.ts";
import { ABSTRACT, ASSERTS, COMMENT, IN, K, NONE, OPTIONAL, OUT, READONLY, REST, STATIC, TYPEOF } from "../tree.ts";
import { sourceTextHasLineTerminatorAfter } from "../../source-text.ts";
import { FormatTrailingCommas } from "../../../options.ts";
import { isSafeToRecurse } from "../../../../model/core/util.ts";

export function typeAnnotation(self: Pinned<Emitter>, ty: u32): void {
  if (ty !== NONE) {
    keyword(self, ":");
    emitterTy(self, ty);
  }
}

export function emitterTy(self: Pinned<Emitter>, id: u32): void {
  "use inline";
  const node = emitterNode(self, id);
  const kind = node.kind;
  if (kind === K.TypeKeyword) {
    source(self, node.start, node.end);
    return;
  }
  if (kind === K.TypeRef && node.b === NONE) {
    entityName(self, node.a);
    return;
  }
  compoundType(self, id);
}

function entityName(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  if (node.kind !== K.QualifiedName) {
    source(self, node.start, node.end);
    return;
  }
  entityName(self, node.a);
  emitterToken(self, ".");
  sourceOf(self, node.b);
}

function compoundType(self: Pinned<Emitter>, id: u32): void {
  if (!isSafeToRecurse(self.stack)) {
    giveUp(self);
    return;
  }
  const node = emitterNode(self, id);
  const needsParentheses = typeNeedsParentheses(self, id, node);
  tokenIf(self, needsParentheses, "(");
  if (node.kind === K.TypeLiteral && shouldHugTypeLiteral(self, id)) {
    objectLike(self, id);
  } else {
    shortcut(self, id, e => {
      bareType(e, id);
    });
  }
  tokenIf(self, needsParentheses, ")");
}

function bareType(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  switch (node.kind) {
    case K.TypeRef:
      entityName(self, node.a);
      typeArguments(self, node.b);
      return;
    case K.LiteralType:
      exprWithoutShortcut(self, node.a);
      return;
    case K.ArrayType:
      emitterTy(self, node.a);
      emitterToken(self, "[]");
      return;
    case K.Union:
      unionType(self, id, false);
      return;
    case K.Intersection:
      group(self, e => {
        intersectionTypes(e, id);
      });
      return;
    case K.TypeLiteral:
      objectLike(self, id);
      return;
    case K.FnType:
      groupIf(self, node.op === T.New, e => {
        tokenIf(e, node.has(ABSTRACT), "abstract ");
        keywordIf(e, node.op === T.New, "new");
        group(e, e2 => {
          signature(e2, id);
        });
      });
      return;
    case K.IndexedAccess:
      emitterTy(self, node.a);
      emitterToken(self, "[");
      emitterTy(self, node.b);
      emitterToken(self, "]");
      return;
    case K.TypeOperator: {
      const op = node.op;
      keyword(self, op === T.Keyof ? "keyof" : op === T.Readonly ? "readonly" : "unique");
      emitterTy(self, node.a);
      return;
    }
    case K.TypeQuery:
      emitterToken(self, "typeof ");
      entityName(self, node.a);
      typeArguments(self, node.b);
      return;
    case K.Tuple:
      tupleType(self, id);
      return;
    case K.Conditional:
      conditionalLike(self, id, false);
      return;
    case K.Infer:
      keyword(self, "infer");
      typeParameter(self, node.a);
      return;
    case K.Mapped:
      mappedType(self, id);
      return;
    case K.TemplateType:
      templateLike(self, id);
      return;
    case K.Predicate:
      tokenIf(self, node.has(ASSERTS), "asserts ");
      sourceOf(self, node.a);
      if (node.b !== NONE) {
        space(self);
        keyword(self, "is");
        emitterTy(self, node.b);
        return;
      }
      return;
    case K.ImportType:
      tokenIf(self, node.has(TYPEOF), "typeof ");
      emitterToken(self, "import(");
      emitterString(self, node.a);
      emitterToken(self, ")");
      if (node.b !== NONE) {
        emitterToken(self, ".");
        entityName(self, node.b);
      }
      typeArguments(self, node.c);
      return;
    case K.NamedElement:
      tokenIf(self, node.has(REST), "...");
      sourceOf(self, node.a);
      tokenIf(self, node.has(OPTIONAL), "?");
      typeAnnotation(self, node.b);
      return;
    case K.RestType:
      emitterToken(self, "...");
      emitterTy(self, node.a);
      return;
    case K.OptionalType:
      emitterTy(self, node.a);
      emitterToken(self, "?");
      return;
    default:
      giveUp(self);
      return;
  }
}

export function shouldHugUnion(self: Pinned<Emitter>, id: u32): boolean {
  let objects: i32 = 0;
  const all = list(self, id);
  let found: boolean = true;
  for (const item of all) {
    const node = emitterNode(self, item);
    const kind = node.kind;
    let holds: boolean;
    if (kind === K.TypeLiteral || kind === K.TypeRef) {
      objects = (objects + 1) | 0;
      holds = node.kind === K.TypeRef || node.len > 0 || !node.has(COMMENT);
    } else {
      holds = (kind as K) === K.TypeKeyword && holdsFor(node.op, op => op === T.Void || op === T.Null);
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found && objects === 1 && !hasCommentsAroundItems(self, id);
}

function unionMembers(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const types = self.tree.listOf(node);
  for (let i = 0; i < types.length; i++) {
    const ty = types[i];
    if (i > 0) {
      line(self);
      emitterToken(self, "| ");
    }
    align(self, 2, e => {
      emitterTy(e, ty);
    });
    if (node.has(COMMENT)) {
      const at = i + 1;
      commentsAfterUnionMember(self, node, ty, at < types.length ? types[at] : null);
    }
  }
}

export function unionType(self: Pinned<Emitter>, id: u32, isIndentedByParent: boolean): void {
  const node = emitterNode(self, id);
  const types = self.tree.listOf(node);
  if (shouldHugUnion(self, id)) {
    for (let i = 0; i < types.length; i++) {
      const ty = types[i];
      tokenIf(self, i > 0, " | ");
      emitterTy(self, ty);
    }
    return;
  }
  const parent = emitterNode(self, node.parent);
  const needsParentheses = typeNeedsParentheses(self, id, node);
  const isOneOfSeveralElements = parent.kind === K.Tuple && parent.len > 1;
  const kind = parent.kind;
  const shouldIndent =
    !(kind === K.Tuple || kind === K.TypeArgs) &&
    (kind === K.Conditional ? self.isOxfmt || (parent.c !== id && parent.d !== id) : !isIndentedByParent);
  const content = (e: Pinned<Emitter>): void => {
    if (needsParentheses) {
      indent(e, e2 => {
        if (!e2.isOxfmt) softLine(e2);
        groupIf(e2, !e2.isOxfmt, e => {
          if (shouldIndent && e.isOxfmt) {
            ifBreaks(e, null, e2 => {
              line(e2);
              emitterToken(e2, "| ");
            });
          } else {
            tokenIfBreaks(e, "| ");
          }
          unionMembers(e, id);
        });
      });
      softLine(e);
      return;
    }
    if (isOneOfSeveralElements) {
      indent(e, e2 => {
        ifBreaks(e2, null, e => {
          emitterToken(e, "(");
          softLine(e);
        });
        groupIf(e2, !e2.isOxfmt, e => {
          if (shouldIndent && e.isOxfmt) {
            ifBreaks(e, null, e2 => {
              line(e2);
              emitterToken(e2, "| ");
            });
          } else {
            tokenIfBreaks(e, "| ");
          }
          unionMembers(e, id);
        });
      });
      softLine(e);
      tokenIfBreaks(e, ")");
      return;
    }
    groupIf(e, !e.isOxfmt, e2 => {
      if (shouldIndent && e2.isOxfmt) {
        ifBreaks(e2, null, e => {
          line(e);
          emitterToken(e, "| ");
        });
      } else {
        tokenIfBreaks(e2, "| ");
      }
      unionMembers(e2, id);
    });
  };
  if (self.isOxfmt) {
    const isIndented = shouldIndent && !needsParentheses;
    group(self, e => {
      indentIf(e, isIndented, e2 => {
        group(e2, content);
      });
    });
    return;
  }
  if (needsParentheses || isOneOfSeveralElements) {
    group(self, content);
    return;
  }
  if (shouldIndent) {
    group(self, e => {
      indent(e, e2 => {
        softLine(e2);
        groupIf(e2, !e2.isOxfmt, e => {
          if (shouldIndent && e.isOxfmt) {
            ifBreaks(e, null, e2 => {
              line(e2);
              emitterToken(e2, "| ");
            });
          } else {
            tokenIfBreaks(e, "| ");
          }
          unionMembers(e, id);
        });
      });
    });
    return;
  }
  groupIf(self, !self.isOxfmt, e => {
    if (shouldIndent && e.isOxfmt) {
      ifBreaks(e, null, e2 => {
        line(e2);
        emitterToken(e2, "| ");
      });
    } else {
      tokenIfBreaks(e, "| ");
    }
    unionMembers(e, id);
  });
}

function intersectionTypes(self: Pinned<Emitter>, id: u32): void {
  let isPreviousObject: boolean = false;
  let isChainIndented: boolean = false;
  const all = list(self, id);
  for (let i = 0; i < all.length; i++) {
    const ty = all[i];
    const tyKind = emitterKind(self, ty);
    const isObject = tyKind === K.TypeLiteral || tyKind === K.Mapped;
    if (i === 0) {
      emitterTy(self, ty);
    } else if (!isPreviousObject && !isObject) {
      indent(self, e => {
        emitterToken(e, " &");
        line(e);
        emitterTy(e, ty);
      });
    } else {
      isChainIndented ||= isPreviousObject !== isObject && i > 1;
      emitterToken(self, " & ");
      indentIf(self, isChainIndented, e => {
        emitterTy(e, ty);
      });
    }
    isPreviousObject = isObject;
  }
}

function tupleType(self: Pinned<Emitter>, id: u32): void {
  emitterToken(self, "[");
  if (emitterNode(self, id).len > 0) {
    group(self, e => {
      softBlockIndent(e, e2 => {
        commaSeparatedNodes(e2, id, FormatTrailingCommas.ES5, emitterTy);
      });
    });
  }
  emitterToken(self, "]");
}

function mappedType(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const mode = !preservesExpandedObjects(self)
    ? GroupMode.Flat
    : sourceTextHasLineTerminatorAfter(sourceText(self), (node.start + 1) >>> 0)
      ? GroupMode.Expand
      : GroupMode.StaysExpanded;
  emitterToken(self, "{");
  startGroupOf(self, mode, null);
  softBlockIndentWithSpace(self, hasBracketSpacing(self), e => {
    tokenIf(e, node.op === T.Plus, "+");
    tokenIf(e, node.op === T.Minus, "-");
    keywordIf(e, node.has(READONLY), "readonly");
    group(e, e2 => {
      emitterToken(e2, "[");
      softBlockIndent(e2, e => {
        sourceOf(e, node.a);
        emitterToken(e, " in ");
        emitterTy(e, node.b);
        if (node.c !== NONE) {
          emitterToken(e, " as ");
          emitterTy(e, node.c);
          return;
        }
      });
      emitterToken(e2, "]");
    });
    tokenIf(e, node.has(IN), "+");
    tokenIf(e, node.has(OUT), "-");
    tokenIf(e, node.has(OPTIONAL), "?");
    typeAnnotation(e, node.d);
    if (e.hasSemicolons) {
      tokenIfBreaks(e, ";");
      return;
    }
  });
  endGroup(self);
  emitterToken(self, "}");
}

export function indexSignature(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  keywordIf(self, node.has(STATIC), "static");
  keywordIf(self, node.has(READONLY), "readonly");
  emitterToken(self, "[");
  group(self, e => {
    softBlockIndent(e, e2 => {
      sourceOf(e2, emitterNode(e2, node.a).a);
      typeAnnotation(e2, emitterNode(e2, node.a).b);
    });
  });
  emitterToken(self, "]");
  typeAnnotation(self, node.b);
}

/** The members of an interface or a type literal. */
export function signatures(self: Pinned<Emitter>, owner: u32): void {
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
    (e, member) => {
      shortcut(e, member, e2 => {
        typeMember(e2, member);
      });
    },
    (e, given, isLast) => {
      if (e.hasSemicolons && !isLast) {
        emitterToken(e, ";");
        return;
      }
      if (e.hasSemicolons && isLast) {
        tokenIfBreaks(e, ";");
        return;
      }
      if (!e.hasSemicolons && !isLast) {
        tokenIfFits(e, ";");
        return;
      }
    },
  );
}

function typeMember(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  switch (node.kind) {
    case K.PropertySignature:
      tokenIf(self, node.has(READONLY), "readonly ");
      emitterKey(self, id);
      tokenIf(self, node.has(OPTIONAL), "?");
      typeAnnotation(self, node.b);
      return;
    case K.IndexSignature:
      indexSignature(self, id);
      return;
    case K.CallSignature:
      groupIf(self, node.op === T.New, e => {
        keywordIf(e, node.op === T.New, "new");
        group(e, e2 => {
          signature(e2, node.b);
        });
      });
      return;
    default:
      group(self, e => {
        methodPrefix(e, node);
        emitterKey(e, id);
        tokenIf(e, node.has(OPTIONAL), "?");
        signature(e, node.b);
      });
      return;
  }
}
