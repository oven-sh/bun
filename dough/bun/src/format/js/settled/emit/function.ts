"use on demand";
"use among threads";
import { NOTHING, cut } from "../../../../../rust/bytes.ts";
import { holdsFor } from "../../../../../rust/core.ts";
import { ch, letters } from "dough";
import { containsChar, indexOfAny } from "../../../../bun-core/string/immutable.ts";
import { written } from "../../../ir/builders.ts";
import { Fallback, type GroupId, type Interned, LineMode } from "../../../ir/element.ts";
import { type FormatElement, FormatElementKind } from "../../../ir/formatter.ts";
import { writeSignatureWithoutLines } from "../../print/arrow-function-expression.ts";
import { Layout, memberModifiers } from "./assignment.ts";
import type { Emitter } from "./call.ts";
import { decorators, isLineBreakAfterDecorator } from "./class.ts";
import { commentsLeading, hasCommentsAroundItems, hasLineBreakAfter, items, leadingCommentsOf } from "./comments.ts";
import { expr } from "./expression.ts";
import { watchedSignature } from "./follow.ts";
import {
  emitterKind,
  emitterNode,
  emitterParent,
  emitterTextOf,
  exactly,
  giveUp,
  isCallee,
  isOnLongLine,
  list,
  params,
  parentKind,
  semicolon,
  shortcut,
  shortcutInGroup,
  slice,
  trailingComma,
} from "./index.ts";
import { commaSeparated, hasEmptyLineBefore, pattern as objectPattern, patternWithoutShortcut } from "./object.ts";
import {
  bestFitting,
  boundary,
  capture,
  captured,
  emitterElement,
  emitterToken,
  emptyToken,
  expandParent,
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
  intern,
  isFlat,
  keyword,
  keywordIf,
  line,
  lineOf,
  mayBreakUnlessFlat,
  softBlockIndent,
  softLine,
  softLineIndentOrSpace,
  sourceOf,
  space,
  tokenIf,
  tokenIfFits,
  unbreakable,
  variant,
  willBreak,
} from "./sink.ts";
import { blockContent } from "./statement.ts";
import { emitterTy, shouldHugUnion, typeAnnotation } from "./types.ts";
import type { Comment } from "../lexer.ts";
import {
  ACCESSIBILITY,
  ASYNC,
  COMMENT,
  CONST,
  DECLARE,
  IN,
  K,
  NONE,
  type Node,
  OPTIONAL,
  OUT,
  OVERRIDE,
  PREFIX,
  READONLY,
  REST,
  STAR,
} from "../tree.ts";
import { FormatTrailingCommas, arrowParenthesesIsAsNeeded } from "../../../options.ts";
import { isSafeToRecurse } from "../../../../model/core/util.ts";
import { type FxHasher } from "../../../../model/rustc-hash.ts";

export function partEq(self: Part, other: Part): boolean {
  return self === other;
}

export const enum Grouped {
  First,
  Last,
}

export class ArrowOptions implements Value {
  constructor(
    readonly assignmentLayout: Layout | null,
    readonly grouped: Grouped | null,
    readonly caches: boolean,
  ) {}

  static default(): ArrowOptions {
    return new ArrowOptions(null, null, false);
  }
}

export class FunctionOptions implements Value {
  constructor(
    readonly caches: boolean,
    /** During a comparison: it's a grouped argument, and its parameters can't break. */
    readonly isGrouped: boolean,
  ) {}

  static default(): FunctionOptions {
    return new FunctionOptions(false, false);
  }
}

export const enum ExprOptionsKind {
  None,
  Arrow,
  Function,
}
export type ExprOptions =
  | { readonly kind: ExprOptionsKind.None }
  | { readonly kind: ExprOptionsKind.Arrow; readonly value: ArrowOptions }
  | { readonly kind: ExprOptionsKind.Function; readonly value: FunctionOptions };

export function exprOptionsOfArrow(self: ExprOptions): ArrowOptions {
  "use inline";
  if (self.kind === ExprOptionsKind.Arrow) return self.value;
  return ArrowOptions.default();
}

export function exprOptionsOfFunction(self: ExprOptions): FunctionOptions {
  "use inline";
  if (self.kind === ExprOptionsKind.Function) return self.value;
  return FunctionOptions.default();
}

export function partHash_49(self: Part, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum Part {
  Head,
  Parameters,
  EmptyParameters,
  ReturnType,
  Body,
}

function cached(self: Pinned<Emitter>, caches: boolean, key: [u32, Part], write: (a: Pinned<Emitter>) => void): void {
  if (!caches) {
    write(self);
    return;
  }
  let formatElement: FormatElement | null = self.cache.get(key);
  if (formatElement === null) {
    formatElement = intern(self, write);
    self.cache.extend(formatElement !== null ? [key, formatElement] : null);
  }
  emitterElement(self, formatElement);
}

export function signatureWithoutLines(self: Pinned<Emitter>, content: Interned): void {
  const content2 = written({ kind: FormatElementKind.Interned, value: content });
  writeSignatureWithoutLines(self.f.capture(content2), self.f);
}

/** `AstNodes.Function` */
export function isFunctionNode(self: Pinned<Emitter>, id: u32): boolean {
  const node = emitterNode(self, id);
  if (node.kind !== K.Fn) return false;
  const kind2 = emitterKind(self, node.parent);
  return !(kind2 === K.MethodSignature || kind2 === K.CallSignature);
}

export function functionBody(self: Pinned<Emitter>, function_: u32): void {
  space(self);
  emitterToken(self, "{");
  blockContent(self, emitterNode(self, function_).d);
  emitterToken(self, "}");
}

export function emitterFunction(self: Pinned<Emitter>, id: u32, options: FunctionOptions): void {
  const node = emitterNode(self, id);
  const caches = options.caches;
  cached(self, caches, [id, Part.Head], e => {
    tokenIf(e, node.has(DECLARE), "declare ");
    tokenIf(e, node.has(ASYNC), "async ");
    emitterToken(e, "function");
    tokenIf(e, node.has(STAR), "*");
    space(e);
    if (node.a !== NONE) sourceOf(e, node.a);
    groupIf(e, e.isOxfmt, e2 => {
      typeParameters(e2, node.b, null);
    });
  });
  if (options.isGrouped) {
    group(self, e => {
      signatureOnOneLine(e, node, e2 => {
        parametersAndReturnType(e2, id, false);
      });
    });
  } else if (caches) {
    group(self, e => {
      exactly(e, e2 => {
        parametersAndReturnType(e2, id, true);
      });
    });
  } else {
    groupedParametersAndReturnType(self, id);
  }
  if (node.d === NONE) {
    semicolon(self);
    return;
  }
  cached(self, caches, [id, Part.Body], e => {
    functionBody(e, id);
  });
}

/** During a comparison, for a signature whose soft line breaks are removed. */
function signatureOnOneLine(self: Pinned<Emitter>, function_: Node, write: (a: Pinned<Emitter>) => void): void {
  "use inline";
  const more = staysOnOneLine(self, function_);
  self.flat.matches &&= more;
  unbreakable(self, write);
}

/** After `removeLines` the printer still chooses how to lay out a call. */
function staysOnOneLine(self: Pinned<Emitter>, function_: Node): boolean {
  const params = emitterTextOf(self, function_.list);
  return (
    (self.isOxfmt && function_.kind === K.Arrow) ||
    !isOnLongLine(self, self.flat.cursor) ||
    (function_.c === NONE && !containsChar(1 <= params.length ? cut(params, 1) : NOTHING, ch("(")))
  );
}

export function groupedParametersAndReturnType(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const last = node.c === NONE ? node.list : node.c;
  group(self, e => {
    shortcutInGroup(e, node.list, last, e2 => {
      parametersAndReturnType(e2, id, false);
    });
  });
}

function canGroupFunctionParameters(self: Pinned<Emitter>, node: Node): boolean {
  if (!(node.c !== NONE && emitterNode(self, node.list).len === 1)) return false;
  const list2 = list(self, node.b);
  const holds =
    list2.length === 0
      ? true
      : list2.length === 1
        ? emitterNode(self, list2[0]).b === NONE && emitterNode(self, list2[0]).c === NONE
        : false;
  return holds;
}

function parametersAndReturnType(self: Pinned<Emitter>, id: u32, caches: boolean): void {
  const node = emitterNode(self, id);
  const parameters = (e: Pinned<Emitter>): void => {
    cached(e, caches, [id, Part.Parameters], e2 => {
      formalParameters(e2, id);
    });
  };
  const returnType = (e: Pinned<Emitter>): void => {
    cached(e, caches, [id, Part.ReturnType], e2 => {
      typeAnnotation(e2, node.c);
    });
  };
  if (isFlat(self) || !canGroupFunctionParameters(self, node)) {
    parameters(self);
    returnType(self);
    return;
  }
  if (self.flat.isOn) {
    const groups = groupsParameters(self, node.c);
    groupIf(self, groups, parameters);
    const before = self.follow.forcedBreaks;
    returnType(self);
    self.flat.matches &&= groups || before === self.follow.forcedBreaks;
    return;
  }
  const parameters2 = capture(self, parameters);
  const returnType2 = capture(self, returnType);
  capturedParametersAndReturnType(self, node.c, parameters2, returnType2);
}

/** Of a function type, or of a member of an interface or a type literal. */
export function signature(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const parameters = (e: Pinned<Emitter>): void => {
    typeParameters(e, node.b, null);
    formalParameters(e, id);
  };
  const returnType = (e: Pinned<Emitter>): void => {
    const nodeKind = node.kind;
    const kind2 = emitterKind(e, node.parent);
    if (nodeKind === K.FnType) {
      space(e);
      keyword(e, "=>");
      emitterTy(e, node.c);
      return;
    }
    if (kind2 === K.MethodSignature) {
      group(e, e2 => {
        typeAnnotation(e2, node.c);
      });
      return;
    }
    typeAnnotation(e, node.c);
  };
  if (isFlat(self) || !canGroupFunctionParameters(self, node)) {
    parameters(self);
    returnType(self);
    return;
  }
  if (self.flat.isOn) {
    const groups = groupsParameters(self, node.c);
    groupIf(self, groups, parameters);
    const before = self.follow.forcedBreaks;
    returnType(self);
    self.flat.matches &&= groups || before === self.follow.forcedBreaks;
    return;
  }
  const parameters2 = capture(self, parameters);
  const returnType2 = capture(self, returnType);
  capturedParametersAndReturnType(self, node.c, parameters2, returnType2);
}

/** During a comparison, for a function whose parameters can be grouped. */
function groupsParameters(self: Pinned<Emitter>, returnType: u32): boolean {
  const returnTypeKind = emitterKind(self, returnType);
  const isObject = returnTypeKind === K.TypeLiteral || returnTypeKind === K.Mapped;
  const more = isObject || indexOfAny(emitterTextOf(self, returnType), letters("{`/")) === null;
  self.flat.matches &&= more;
  return isObject;
}

/** The end of `write_parameters_and_return_type`, for a function whose parameters can be grouped. */
function capturedParametersAndReturnType(self: Pinned<Emitter>, ty: u32, parameters: Interned, returnType: Interned): void {
  const tyKind = emitterKind(self, ty);
  if (tyKind === K.TypeLiteral || tyKind === K.Mapped || willBreak(self, returnType)) {
    groupIf(self, true, e => {
      captured(e, parameters);
    });
    captured(self, returnType);
    return;
  }
  if (willBreak(self, parameters) || !containsChar(emitterTextOf(self, ty), ch("{"))) {
    groupIf(self, false, e => {
      captured(e, parameters);
    });
    captured(self, returnType);
    return;
  }
  if (emitterNode(self, emitterNode(self, emitterNode(self, ty).parent).list).has(COMMENT)) {
    giveUp(self);
    return;
  }
  const variants = variant(self, e => {
    groupIf(e, false, e2 => {
      captured(e2, parameters);
    });
    captured(e, returnType);
  });
  const variants2 = variant(self, e => {
    groupIf(e, true, e2 => {
      captured(e2, parameters);
    });
    captured(e, returnType);
  });
  bestFitting(self, [variants, variants2], Fallback.FlattestIfStable);
}

function canAvoidParentheses(self: Pinned<Emitter>, arrow: Node): boolean {
  return (
    arrowParenthesesIsAsNeeded(self.f.options().arrowParentheses) &&
    arrow.kind === K.Arrow &&
    self.tree.canAvoidParentheses([arrow.b, arrow.list, arrow.c]) &&
    !emitterNode(self, arrow.list).has(COMMENT)
  );
}

export function shouldHugFunctionParameters(self: Pinned<Emitter>, id: u32, hasNoParentheses: boolean): boolean {
  const idParams = params(self, id);
  if (idParams.length !== 1) return false;
  const only = idParams[0];
  const param = emitterNode(self, only);
  const kind2 = emitterKind(self, param.b);
  const hasObjectType = kind2 === K.TypeLiteral || kind2 === K.Mapped;
  let holds: boolean = (param.flags & (REST | ACCESSIBILITY | OVERRIDE | READONLY)) === 0;
  if (holds) {
    const kind2 = emitterKind(self, param.a);
    if (kind2 === K.This) {
      holds = hasObjectType;
    } else if (kind2 === K.Ident) {
      holds = param.c === NONE && (hasNoParentheses || hasObjectType);
    } else {
      const kind = emitterKind(self, param.c);
      if (kind === K.Object || kind === K.Array) {
        holds = emitterNode(self, param.c).len === 0;
      } else {
        const k = kind as K;
        if (k === K.None || k === K.Ident) {
          holds = true;
        } else {
          holds = false;
        }
      }
    }
  }
  return holds && !hasCommentsAroundItems(self, param.parent);
}

export function hasOnlySimpleParameters(self: Pinned<Emitter>, id: u32, allowsTypes: boolean): boolean {
  const found = params(self, id).every(item => {
    const param = emitterNode(self, item);
    const holds = !param.has(REST) && holdsFor(emitterKind(self, param.a), kind2 => kind2 === K.Ident || kind2 === K.This);
    return holds && param.c === NONE && (allowsTypes || param.b === NONE);
  });
  return found;
}

function isInTestCall(self: Pinned<Emitter>, function_: u32): boolean {
  const parent = emitterParent(self, function_);
  return emitterKind(self, parent) === K.Call && self.isTestCall(parent);
}

export function formalParameters(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const params = list(self, node.list);
  if (params.length === 0) {
    emitterToken(self, "()");
    return;
  }
  const last = params[params.length - 1];
  if (canAvoidParentheses(self, node)) {
    sourceOf(self, last);
    return;
  }
  emitterToken(self, "(");
  const hugs = shouldHugFunctionParameters(self, id, false) && emitterNode(self, last).d === NONE;
  if (hugs || isInTestCall(self, id)) {
    for (let i = 0; i < params.length; i++) {
      const param = params[i];
      if (i > 0) keyword(self, ",");
      formalParameter(self, param, hugs);
    }
    emitterToken(self, ")");
    return;
  }
  const modifiers = ACCESSIBILITY | OVERRIDE | READONLY;
  const hasModifiers = params.some(x => emitterNode(self, x).has(modifiers));
  const hasRest = emitterNode(self, last).has(REST);
  softBlockIndent(self, e => {
    items(
      e,
      node.list,
      emitterNode(e, node.list).start,
      (e2, given, next, comment) => {
        const emptyLineBefore = hasEmptyLineBefore(e2, next, comment);
        if (emptyLineBefore) {
          lineOf(e2, LineMode.Empty);
          return;
        }
        if (!emptyLineBefore && hasModifiers) {
          hardLine(e2);
          return;
        }
        line(e2);
      },
      (e, param) => {
        shortcut(e, param, e2 => {
          formalParameter(e2, param, false);
        });
      },
      (e, given, isLast) => {
        if (!isLast) {
          emitterToken(e, ",");
          return;
        }
        if (isLast && hasRest) return;
        trailingComma(e, FormatTrailingCommas.Arguments);
      },
    );
  });
  emitterToken(self, ")");
}

function formalParameter(self: Pinned<Emitter>, id: u32, isHugged: boolean): void {
  const node = emitterNode(self, id);
  if (node.d === NONE) {
    undecoratedParameter(self, node, isHugged);
    return;
  }
  groupIf(self, !self.isOxfmt, e => {
    groupIf(e, e.isOxfmt, e2 => {
      if (isLineBreakAfterDecorator(e2, node.d)) expandParent(e2);
      decorators(e2, node.d, false);
    });
    group(e, e2 => {
      undecoratedParameter(e2, node, true);
    });
  });
}

function undecoratedParameter(self: Pinned<Emitter>, node: Node, isHugged: boolean): void {
  const pattern = emitterKind(self, node.a);
  if (pattern === K.This || node.has(REST)) {
    tokenIf(self, node.has(REST), "...");
    objectPattern(self, node.a);
    typeAnnotation(self, node.b);
    return;
  }
  const isGroup = (pattern as K) !== K.Ident || self.isOxfmt;
  const ty = emitterNode(self, node.b);
  let cannotBreak2: boolean = node.c === NONE && (pattern as K) === K.Ident;
  if (cannotBreak2) {
    const kind = ty.kind;
    if (kind === K.TypeRef) {
      cannotBreak2 = ty.b === NONE;
    } else {
      const k = kind as K;
      if (k === K.None || k === K.TypeKeyword) {
        cannotBreak2 = true;
      } else {
        cannotBreak2 = false;
      }
    }
  }
  groupIf(self, isGroup && !cannotBreak2 && !isHugged, e => {
    memberModifiers(e, node);
    groupIf(e, isGroup && node.c !== NONE, e2 => {
      patternWithoutShortcut(e2, node.a);
      tokenIf(e2, node.has(OPTIONAL), "?");
      typeAnnotation(e2, node.b);
    });
    if (node.c !== NONE) {
      space(e);
      keyword(e, "=");
      expr(e, node.c);
      return;
    }
  });
}

export function arrowFunction(self: Pinned<Emitter>, id: u32, options: ArrowOptions): void {
  emitterArrow(self, id, options, false);
}

function hasComplexSignature(self: Pinned<Emitter>, id: u32): boolean {
  const node = emitterNode(self, id);
  return node.b !== NONE || !hasOnlySimpleParameters(self, id, true) || (node.c !== NONE && params(self, id).length !== 0);
}

function shouldAddParensIfNotBreak(self: Pinned<Emitter>, body: u32): boolean {
  if (emitterKind(self, body) !== K.Cond) return false;
  let leftmost = emitterNode(self, body);
  for (;;) {
    const kind = leftmost.kind;
    let node2: Node;
    matched: {
      switch (kind) {
        case K.Seq: {
          const all = self.tree.listOf(leftmost);
          node2 = emitterNode(self, all.length > 0 ? all[0] : NONE);
          break matched;
        }
        case K.Update:
          if (leftmost.has(PREFIX)) return true;
          break;
        case K.Assign:
          if (emitterKind(self, leftmost.a) === K.Object) return true;
          break;
        case K.Binary:
        case K.Logical:
        case K.Dot:
        case K.Index:
        case K.Tagged:
        case K.Call:
        case K.Cond:
        case K.As:
        case K.Satisfies:
        case K.NonNull:
          break;
        default:
          return (kind as K) !== K.Object;
      }
      node2 = emitterNode(self, leftmost.a);
    }
    leftmost = node2;
  }
}

function emitterArrow(self: Pinned<Emitter>, id: u32, options: ArrowOptions, isNested: boolean): void {
  if (!isSafeToRecurse(self.stack)) {
    giveUp(self);
    return;
  }
  const node = emitterNode(self, id);
  const expandLastArg = options.grouped === Grouped.Last;
  const isChain = !expandLastArg && emitterKind(self, node.d) === K.Arrow;
  let tail: u32 = id;
  let shouldBreakChain: boolean = false;
  if (isChain) {
    shouldBreakChain = hasComplexSignature(self, tail);
    while (emitterKind(self, emitterNode(self, tail).d) === K.Arrow) {
      tail = emitterNode(self, tail).d;
      shouldBreakChain = shouldBreakChain || hasComplexSignature(self, tail);
    }
  }
  const body = emitterNode(self, tail).d;
  const addsParens = shouldAddParensIfNotBreak(self, body);
  const comments: Lasting<Comment[]> = emitterKind(self, body) === K.Jsx ? [] : commentsLeading(self, emitterNode(self, tail), body);
  const hasOwnLineComment = hasLineBreakAfter(self, comments);
  const holds =
    comments.length !== 0 && holdsFor(emitterKind(self, body), kind2 => kind2 === K.Body || kind2 === K.Seq || kind2 === K.Arrow);
  if (holds || (emitterKind(self, body) === K.Seq && emitterNode(self, tail).has(COMMENT))) {
    giveUp(self);
    return;
  }
  const bodyKind = emitterKind(self, body);
  let isBodyOnSameLine: boolean;
  matched: {
    if (hasOwnLineComment) {
      isBodyOnSameLine = addsParens && expandLastArg && self.isOxfmt;
      break matched;
    }
    switch (bodyKind) {
      case K.Body:
      case K.Seq:
      case K.Array:
      case K.Object:
      case K.Jsx:
      case K.Arrow:
        isBodyOnSameLine = true;
        break matched;
      case K.Template:
      case K.Tagged:
        isBodyOnSameLine = self.isMultilineTemplateStartingOnSameLine(body);
        break matched;
    }
    isBodyOnSameLine = addsParens && (!shouldBreakChain || (expandLastArg && self.isOxfmt));
  }
  const isBodyOnSameLine2 = isBodyOnSameLine;
  const breaksWithChain = isChain && isBodyOnSameLine2 && addsParens && self.isOxfmt;
  const formatBody = (e: Pinned<Emitter>): void => {
    const body = (e: Pinned<Emitter>): void => {
      arrowBody(e, tail, options);
    };
    if (isBodyOnSameLine2 && !addsParens) {
      space(e);
      body(e);
      return;
    }
    if (breaksWithChain) {
      softLineIndentOrSpace(e, e2 => {
        tokenIfFits(e2, "(");
        body(e2);
        tokenIfFits(e2, ")");
      });
      if (expandLastArg) trailingComma(e, FormatTrailingCommas.All);
      if (expandLastArg || emitterKind(e, node.parent) === K.JsxContainer) softLine(e);
      return;
    }
    if (isBodyOnSameLine2) {
      space(e);
      group(e, e2 => {
        mayBreakUnlessFlat(e2);
        tokenIfFits(e2, "(");
        indent(e2, e => {
          softLine(e);
          body(e);
        });
        tokenIfFits(e2, ")");
        if (expandLastArg) trailingComma(e2, FormatTrailingCommas.All);
        if (expandLastArg || emitterKind(e2, node.parent) === K.JsxContainer) softLine(e2);
      });
      return;
    }
    softLineIndentOrSpace(e, body);
    if (expandLastArg) trailingComma(e, FormatTrailingCommas.All);
    if (expandLastArg || emitterKind(e, node.parent) === K.JsxContainer) softLine(e);
  };
  if (!isChain) {
    // The soft line breaks of these type parameters aren't removed.
    self.flat.matches &&=
      !self.flat.isFollowing ||
      self.isOxfmt ||
      node.b === NONE ||
      emitterKind(self, node.parent) !== K.Args ||
      params(self, id).length !== 0;
    if (self.flat.isOn && options.grouped !== null) {
      group(self, e => {
        signatureOnOneLine(e, node, e2 => {
          arrowSignature(e2, id, false, false);
        });
      });
    } else {
      watchedSignature(self, id, e => {
        arrowSignature(e, id, options.caches, isNested);
      });
    }
    space(self);
    emitterToken(self, "=>");
    groupIf(self, !isBodyOnSameLine2 || addsParens, formatBody);
    return;
  }
  const callee = isCallee(self, id);
  const shouldIndentSignatures = callee || options.assignmentLayout !== null;
  const shouldPrintSoftLine = shouldIndentSignatures && options.assignmentLayout !== Layout.BreakAfterOperator;
  const shouldBreakSignatures = callee && (!isBodyOnSameLine2 || breaksWithChain);
  let isOxfmt = !self.isOxfmt;
  if (isOxfmt) {
    const idParentKind = parentKind(self, id);
    let holds: boolean;
    switch (idParentKind) {
      case K.Call:
      case K.New:
      case K.ImportCall:
      case K.Binary:
      case K.Logical:
        holds = true;
        break;
      default:
        holds = false;
    }
    isOxfmt = !holds;
  }
  const isFirstIndented = isOxfmt;
  const rest = (e: Pinned<Emitter>): void => {
    let current: u32 = id;
    while (current !== tail) {
      current = emitterNode(e, current).d;
      space(e);
      emitterToken(e, "=>");
      line(e);
      arrowSignature(e, current, options.caches, false);
    }
  };
  const groupId = sinkGroupId(self);
  group(self, e => {
    groupWith(e, shouldBreakSignatures, groupId, e2 => {
      indentIf(e2, shouldIndentSignatures, e => {
        if (shouldPrintSoftLine) {
          emptyToken(e);
          softLine(e);
        }
        groupWith(e, shouldBreakChain, null, e2 => {
          indentIf(e2, !shouldIndentSignatures && isFirstIndented, e => {
            arrowSignature(e, id, options.caches, false);
            indentIf(e, !shouldIndentSignatures && !isFirstIndented, rest);
          });
        });
      });
    });
    space(e);
    emitterToken(e, "=>");
    indentIfGroupBreaks(e, groupId, formatBody);
    if (callee) {
      ifBreaks(e, groupId, e2 => {
        softLine(e2);
        emptyToken(e2);
      });
      return;
    }
  });
}

function arrowSignature(self: Pinned<Emitter>, id: u32, caches: boolean, shouldRemoveSoftLines: boolean): void {
  const node = emitterNode(self, id);
  const hasParameters = params(self, id).length !== 0;
  const first = node.b === NONE ? node.list : node.b;
  const last = node.c === NONE ? node.list : node.c;
  const flattened = (e: Pinned<Emitter>): void => {
    cached(e, caches, [id, Part.Parameters], e2 => {
      if (!hasParameters) {
        if (node.c === NONE && caches) {
          e2.f.writeElement({ kind: FormatElementKind.Nop });
        }
        typeAnnotation(e2, node.c);
        return;
      }
      const write = (e: Pinned<Emitter>): void => {
        typeParameters(e, node.b, null);
        formalParameters(e, id);
        typeAnnotation(e, node.c);
      };
      // After `removeLines` the printer still chooses how to lay out a call.
      const inside = slice(e2, (emitterNode(e2, node.list).start + 1) >>> 0, emitterNode(e2, last).end);
      if (caches && !e2.isOxfmt && containsChar(inside, ch("("))) {
        exactly(e2, write);
        return;
      }
      shortcutInGroup(e2, first, last, write);
    });
  };
  group(self, e => {
    tokenIf(e, node.has(ASYNC), "async ");
    if (!hasParameters) {
      cached(e, caches, [id, Part.EmptyParameters], e2 => {
        typeParameters(e2, node.b, null);
        emitterToken(e2, "()");
      });
    }
    if (shouldRemoveSoftLines) {
      const content = capture(e, flattened);
      signatureWithoutLines(e, content);
      return;
    }
    flattened(e);
  });
}

function arrowBody(self: Pinned<Emitter>, arrow: u32, options: ArrowOptions): void {
  const body = emitterNode(self, arrow).d;
  const kind = emitterKind(self, body);
  if (kind === K.Arrow) {
    emitterArrow(self, body, options, true);
    return;
  }
  cached(self, options.caches, [arrow, Part.Body], e => {
    switch (kind as K) {
      case K.Body:
        functionBody(e, arrow);
        return;
      case K.Seq:
        emitterToken(e, "(");
        expr(e, body);
        emitterToken(e, ")");
        return;
      case K.Jsx:
        expr(e, body);
        return;
      default:
        leadingCommentsOf(e, body, commentsLeading(e, emitterNode(e, arrow), body));
        expr(e, body);
        return;
    }
  });
}

export function typeParameter(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  keywordIf(self, node.has(CONST), "const");
  keywordIf(self, node.has(IN), "in");
  keywordIf(self, node.has(OUT), "out");
  sourceOf(self, node.a);
  const all: Lasting<[string, u32][]> = [
    ["extends", node.b],
    ["=", node.c],
  ];
  for (const [operator, ty] of all) {
    if (ty !== NONE) {
      const groupId = sinkGroupId(self);
      space(self);
      emitterToken(self, operator);
      indentedLineGroup(self, groupId);
      boundary(self);
      indentIfGroupBreaks(self, groupId, e => {
        if (emitterKind(e, ty) === K.Union) emptyToken(e);
        emitterTy(e, ty);
      });
    }
  }
}

export function typeParameters(self: Pinned<Emitter>, id: u32, groupId: GroupId | null): void {
  "use inline";
  if (id === NONE) return;
  if (groupId === null) {
    shortcut(self, id, e => {
      typeParameterList(e, id, null);
    });
    return;
  }
  typeParameterList(self, id, groupId);
}

function typeParameterList(self: Pinned<Emitter>, id: u32, groupId: GroupId | null): void {
  const params = list(self, id);
  const owner = emitterNode(self, id).parent;
  if (isInTestCall(self, owner)) {
    giveUp(self);
    return;
  }
  const needsComma =
    self.needsCommaAfterTypeParameter &&
    emitterKind(self, owner) === K.Arrow &&
    params.length === 1 &&
    emitterNode(self, params[0]).b === NONE;
  groupWith(self, false, groupId, e => {
    emitterToken(e, "<");
    softBlockIndent(e, e2 => {
      items(
        e2,
        id,
        emitterNode(e2, id).start,
        (e, given, given2, given3) => {
          line(e);
        },
        (e, param) => {
          shortcut(e, param, e2 => {
            typeParameter(e2, param);
          });
        },
        (e, given, isLast) => {
          if (!isLast || needsComma) {
            emitterToken(e, ",");
            return;
          }
          trailingComma(e, FormatTrailingCommas.ES5);
        },
      );
    });
    emitterToken(e, ">");
  });
}

export function typeArguments(self: Pinned<Emitter>, id: u32): void {
  "use inline";
  if (id !== NONE) {
    shortcut(self, id, e => {
      typeArgumentList(e, id);
    });
  }
}

function typeArgumentList(self: Pinned<Emitter>, id: u32): void {
  const args = list(self, id);
  if (args.length === 1) {
    const only2 = args[0];
    if (shouldInlineTypeArgument(self, id, only2)) {
      emitterToken(self, "<");
      emitterTy(self, only2);
      emitterToken(self, ">");
      return;
    }
  }
  group(self, e => {
    emitterToken(e, "<");
    softBlockIndent(e, e2 => {
      commaSeparated(e2, id, null, emitterTy);
    });
    emitterToken(e, ">");
  });
}

function shouldInlineTypeArgument(self: Pinned<Emitter>, list: u32, only: u32): boolean {
  const node = emitterNode(self, only);
  const nodeKind = node.kind;
  switch (nodeKind) {
    case K.TypeLiteral:
    case K.Mapped:
      return true;
    case K.TypeKeyword:
    case K.TemplateType:
    case K.LiteralType:
      break;
    case K.TypeRef:
      if (node.b === NONE) break;
      return false;
    case K.Union:
      if (shouldHugUnion(self, only)) break;
      return false;
    default:
      return false;
  }
  const declarator = emitterNode(self, emitterNode(self, emitterNode(self, list).parent).parent);
  const isAnnotation = declarator.kind === K.Declarator && declarator.b === emitterNode(self, list).parent;
  return !(isAnnotation && emitterKind(self, declarator.c) === K.Arrow);
}
