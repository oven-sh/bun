"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiGraphic, startsWithText } from "../../../rust/bytes.ts";
import { Ref, holdsFor } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { type Aim, ToPlace, aim, aimed } from "../../../rust/pointers.ts";
import { roomyRecords } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { isAssignmentTarget, typeOfExpr } from "../../ahead.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { EntryKind, HashMap } from "../../model/std/collections/hash/map.ts";
import { OfU32, type SemaAtom, atomIsNone, atomIsSome, constructor, esModule, let_, numberToString } from "../atom.ts";
import { FnOwnerKind, type MemberOwner, MemberOwnerKind, symbolIdIsSome } from "../bind/index.ts";
import { checkerIsInCompileBuild } from "./aot/compiled-file.ts";
import { DiagnosticClass, diagnosticClassOfGrammarCode } from "./aot/diagnostic-class.ts";
import {
  earlyGrammarErrorAt,
  earlyGrammarErrorOnNode,
  earlyGrammarErrorOnTokenAfter,
  earlyGrammarErrorOnTokenBefore,
  errorWithClass,
} from "./aot/early-errors/sink.ts";
import { functionDirectiveErrorClass } from "./aot/early-errors/syntax-class.ts";
import { enumTypeOfMember } from "./decl.ts";
import { declarationNameAt } from "./errors-access.ts";
import { reportConflictsOfLateBoundMembers } from "./errors-duplicates.ts";
import { checkGrammarModifiers } from "./errors-grammar-modifiers.ts";
import { emitModuleFormatOfFile } from "./errors-modules.ts";
import { hasParseDiagnostics, startOfType } from "./errors-type-nodes.ts";
import { sourceText } from "./explain.ts";
import type { Checker } from "./flow.ts";
import { atoms, checkerBound, checkerHir, data } from "./index.ts";
import { spanOfToken } from "./related.ts";
import { propertyNameOfType, writtenName } from "./shape.ts";
import { type Arg, ArgKind, Reported, error as sinkError, errorAt, grammarErrorAt } from "./sink.ts";
import {
  endOfBracketAt,
  endOfBrackets,
  endOfFn,
  endOfParam,
  endOfPat,
  endOfTokenAt,
  endOfTypeNodeFrom,
  getErrorRangeForNode,
  isWordAt,
  lineBreakLen,
  skipTrivia,
  skipTriviaBack,
  spansWordAt,
  startOfTokenBefore,
  tokenEnd,
} from "./spans.ts";
import {
  BinOp,
  type ExprId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_DEFINITE,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FLAGS_OPTIONAL,
  FLAGS_READONLY,
  FLAGS_REPARSED,
  FLAGS_REST,
  FLAGS_STATIC,
  FileKind,
  type Flags,
  FnBodyKind,
  type FnId,
  FnKind,
  type Func,
  type MemberId,
  ModifierKindTag,
  ODD_JUMP,
  type ParamId,
  type PatId,
  PatKindTag,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  type Span,
  type StmtId,
  StmtKindTag,
  type TextRange,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  UnOp,
  type VarDeclId,
  VarKind,
  equalsModifierKind,
  equalsPropKey,
  exprIdIsNone,
  exprIdIsSome,
  fileInIsInJsdoc,
  fileInModifierList,
  fileInPropModifiers,
  hasBodyNode,
  isBigintLiteralAt,
  isDynamicName,
  isEntityNameExpression,
  isParenthesized,
  isPrivateNameAt,
  isSignedNumericLiteral,
  isStringOrNumericLiteralLike,
  modifierText,
  paramIdFrom,
  paramIdIsNone,
  paramIdIsSome,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  typeParamIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import { isProtoSetter } from "../hir/runtime-syntax.ts";
import { bigintTokenValue } from "../json.ts";
import {
  type FileInInArena,
  Kind,
  type Node,
  NodeDataKind,
  exprIdToNode,
  fnIdToNode,
  kindIsFunctionLike,
  kindIsIterationStatement,
  memberIdToNode,
  nodeIsSome,
  nodeToNode,
  paramIdToNode,
  patIdToNode,
  propIdToNode,
  stmtIdToNode,
  typeParamIdToNode,
  varDeclIdToNode,
} from "../node.ts";
import type { FileId } from "../program.ts";
import { ModuleKind, ScriptTarget, moduleKindCmp, scriptTargetCmp } from "../resolve.ts";
import { TypeDataKind, type TypeId } from "../types.ts";
import { numberRepeated } from "../util.ts";

const GET_ACCESSOR: u8 = 1;

const SET_ACCESSOR: u8 = 2;

const PROPERTY_ASSIGNMENT: u8 = 4;

const METHOD: u8 = 8;

const GET_OR_SET_ACCESSOR: u8 = GET_ACCESSOR | SET_ACCESSOR;

/** `grammarErrorOnNode` */
export function grammarErrorOnNode<U>(
  self: Checker,
  file: FileId,
  node: U,
  code: u32,
  args: Lasting<Arg[]>,
  toNode: (exprId: U, file: Pinned<FileInInArena>) => Node,
): boolean {
  "use cold";
  const isReported = !hasParseDiagnostics(checkerHir(self, file));
  if (isReported) {
    const next = diagnosticClassOfGrammarCode(code);
    sinkError<U>(self, file, node, code, args, toNode).class_ = next;
  }
  return isReported;
}

/** `grammarErrorOnNodeSkippedOnNoEmit` */
function grammarErrorOnNodeSkippedOnNoEmit(self: Checker, file: FileId, node: PatId, code: u32, args: Lasting<Arg[]>): boolean {
  const isReported = !hasParseDiagnostics(checkerHir(self, file));
  if (isReported) {
    const reported = sinkError<PatId>(self, file, node, code, args, patIdToNode);
    reported.class_ = DiagnosticClass.TypeScriptGrammar;
    reported.skippedOnNoEmit = true;
  }
  return isReported;
}

/** `grammarErrorOnNode` for the token `token` immediately before `pos`. */
function grammarErrorOnTokenBefore(self: Checker, file: FileId, pos: u32, token: Bytes, code: u32): boolean {
  const start = startOfTokenBefore(cowDeref_U8s(checkerHir(self, file).text), pos, token);
  return start !== null && grammarErrorAt(self, [file, start, (start + (token.length >>> 0)) >>> 0], code, []);
}

/** `grammarErrorOnNode` for the `token` immediately after `end`. */
function grammarErrorOnTokenAfter(self: Checker, file: FileId, end: u32, token: u8, code: u32): boolean {
  const text = checkerHir(self, file).text;
  const start = skipTrivia(cowDeref_U8s(text), end) >>> 0;
  const all = cowDeref_U8s(text);
  return start < all.length && all[start] === token && grammarErrorAt(self, [file, start, (start + 1) >>> 0], code, []);
}

/**
 * `checkGrammarForInvalidQuestionMark` and `checkGrammarForInvalidExclamationToken` for
 * `node.PostfixToken()`, which follows the name at `name`.
 */
function checkGrammarForInvalidPostfixToken(self: Checker, file: FileId, name: u32, token: u8, code: u32): boolean {
  const end = endOfName(cowDeref_U8s(checkerHir(self, file).text), name);
  return end !== null && grammarErrorOnTokenAfter(self, file, end >>> 0, token, code);
}

/** Both checks for an object literal member: 1162 and 1255. `start` is `Prop.postfixToken`. */
function checkGrammarForInvalidPostfixTokenInObjectLiteral(self: Checker, file: FileId, start: u32): boolean {
  if (start === 0) return false;
  const all = cowDeref_U8s(checkerHir(self, file).text);
  const code = start < all.length && all[start] === ch("!") ? 1255 : 1162;
  return earlyGrammarErrorAt(self, [file, start, (start + 1) >>> 0], code, []);
}

/** `checkGrammarBreakOrContinueStatement` */
export function checkGrammarBreakOrContinueStatement(self: Checker, file: FileId, s: StmtId): boolean {
  const hir = checkerHir(self, file);
  if ((hir.rareSyntax & ODD_JUMP) === 0) return false;
  const kind = hir.stmts[s].kind;
  let targetLabel: u32;
  let isBreak: boolean;
  if (kind.kind === StmtKindTag.Break) {
    targetLabel = kind.value;
    isBreak = true;
  } else if (kind.kind === StmtKindTag.Continue) {
    targetLabel = kind.value;
    isBreak = false;
  } else {
    return false;
  }
  let current: Node = hir.node<StmtId>(s, stmtIdToNode);
  while (nodeIsSome(current)) {
    const kind = hir.withKind(current);
    if (kindIsFunctionLike(kind) || kind === Kind.ClassStaticBlockDeclaration)
      return earlyGrammarErrorOnNode<StmtId>(self, file, s, 1107, [], stmtIdToNode);
    const kind2 = kind as Kind;
    if (kind2 === Kind.LabeledStatement) {
      // `continue` can only target labels that are on iteration statements.
      const data = hir.data(current);
      if (data.kind === NodeDataKind.Stmt) {
        const labeled = data.value;
        const kind = hir.stmts[labeled].kind;
        if (kind.kind === StmtKindTag.Labeled) {
          const { label, body } = kind;
          if (atomIsSome(targetLabel) && label === targetLabel)
            return (
              !isBreak && !isIterationStatement(hir, body, true) && earlyGrammarErrorOnNode<StmtId>(self, file, s, 1115, [], stmtIdToNode)
            );
        }
      }
    } else {
      if (kind2 === Kind.SwitchStatement && isBreak && atomIsNone(targetLabel)) return false;
      if (atomIsNone(targetLabel) && kindIsIterationStatement(kind)) return false;
    }
    current = hir.parent(current);
  }
  const some = atomIsSome(targetLabel);
  const code = some && isBreak ? 1116 : some && !isBreak ? 1115 : !some && isBreak ? 1105 : 1104;
  return earlyGrammarErrorOnNode<StmtId>(self, file, s, code, [], stmtIdToNode);
}

/** Duplicate-label check from `checkLabeledStatement` (TS1114). */
export function checkGrammarDuplicateLabel(self: Checker, file: FileId, s: StmtId, label: SemaAtom): void {
  const hir = checkerHir(self, file);
  let current: Node = hir.parent(hir.node<StmtId>(s, stmtIdToNode));
  // ECMAScript starts an empty label set in a class static block. `tsc` searches past it.
  let isInLabelSet: boolean = true;
  while (nodeIsSome(current) && !kindIsFunctionLike(hir.withKind(current))) {
    const data = hir.data(current);
    if (data.kind === NodeDataKind.Stmt) {
      const outer = data.value;
      const kind = hir.stmts[outer].kind;
      if (kind.kind === StmtKindTag.Labeled && kind.label === label) {
        const at = hir.stmts[s].start;
        const args: Arg = { kind: ArgKind.Atom, value: label };
        if (isInLabelSet) earlyGrammarErrorAt(self, [file, at, 0], 1114, [args]);
        else grammarErrorAt(self, [file, at, 0], 1114, [args]);
        break;
      }
    }
    const more = hir.withKind(current) !== Kind.ClassStaticBlockDeclaration;
    isInLabelSet &&= more;
    current = hir.parent(current);
  }
}

/** `checkGrammarFunctionLikeDeclaration` */
export function checkGrammarFunctionLikeDeclaration(self: Checker, file: FileId, func: FnId): boolean {
  const hir = checkerHir(self, file);
  // FOR SPEED: most functions have no modifiers.
  const kind = hir.fns[func].kind;
  const mayHaveModifiers =
    kind === FnKind.Expr || kind === FnKind.Arrow
      ? (hir.fns[func].flags & FLAGS_ASYNC) !== 0
      : !(kind === FnKind.FunctionType || kind === FnKind.ConstructorType);
  return (
    (mayHaveModifiers && checkGrammarModifiers<FnId>(self, file, func, fnIdToNode)) ||
    checkGrammarTypeParameterList(self, hir, file, func) ||
    checkGrammarParameterList(self, hir, file, func) ||
    checkGrammarArrowFunction(self, hir, file, func) ||
    checkGrammarForUseStrictSimpleParameterList(self, hir, file, func)
  );
}

/**
 * `checkGrammarTypeParameterList`: `<>`. Before an arrow function the parser rejects it. The
 * list isn't stored. It's whatever precedes `anchor`, the token where `parseParameters`
 * starts, whether or not that's a `(`. A signature that the reparser builds from JSDoc tags
 * has no list.
 */
function checkGrammarTypeParameterList(self: Checker, hir: Pinned<FileInInArena>, file: FileId, func: FnId): boolean {
  const text = cowDeref_U8s(hir.text);
  const f = hir.fns[func];
  if (!f.typeParams.isEmpty() || f.kind === FnKind.Arrow || (f.flags & FLAGS_REPARSED) !== 0) return false;
  const parameters = hir.skipTriviaOfNodeAt(f.anchor);
  const lastByte = lastByteOfTokenBefore(text, parameters);
  if (lastByte !== null && lastByte !== ch(">")) return false;
  const close = skipTriviaBack(text, parameters);
  if (!endsWithText(cut(text, 0, close), ">")) return false;
  // `typeParameters.Pos()`, which is its `End()`.
  const greaterThan = hir.skipTriviaOfNodeAt(((close >>> 0) - 1) >>> 0);
  const pos = skipTriviaBack(text, greaterThan);
  const end = skipTrivia(text, pos) + 1;
  return endsWithText(cut(text, 0, pos), "<") && earlyGrammarErrorAt(self, [file, ((pos >>> 0) - 1) >>> 0, end >>> 0], 1098, []);
}

/** `checkGrammarParameterList` */
function checkGrammarParameterList(self: Checker, hir: Pinned<FileInInArena>, file: FileId, func: FnId): boolean {
  const f = hir.fns[func];
  // `isErasedSyntax`, for the errors on a token.
  const isErased = !hasBodyNode(f);
  let seenOptionalParameter: boolean = false;
  const from = f.params.start;
  const end = (f.params.start + f.params.len) >>> 0;
  const count = end - from;
  for (let i = 0; i < count; i++) {
    const p = paramIdFrom(from + i);
    const parameter = hir.params[p];
    const isOptional = (parameter.flags & FLAGS_OPTIONAL) !== 0;
    if ((parameter.flags & FLAGS_REST) !== 0) {
      const name = hir.pats[parameter.pat].pos;
      // The `...` and the `?` that the reparser makes for a `@param` tag are positioned at the tag.
      const tag: TextRange | null = (f.flags & FLAGS_REPARSED) !== 0 ? parameter.loc : null;
      if (i !== f.params.len - 1) {
        if (tag !== null) return grammarErrorAt(self, [file, tag.pos, tag.end], 1014, []);
        if (isErased) return grammarErrorOnTokenBefore(self, file, name, letters("..."), 1014);
        return earlyGrammarErrorOnTokenBefore(self, file, name, letters("..."), 1014);
      }
      // `checkGrammarForDisallowedTrailingComma`. A signature that the reparser builds
      // from JSDoc tags has no list in the source.
      if (
        (f.kind === FnKind.Arrow || holdsFor(cowDeref_U8s(hir.text), all => f.anchor < all.length && all[f.anchor] === ch("("))) &&
        !hir.isAmbient(hir.node<ParamId>(p, paramIdToNode))
      ) {
        const end = endOfParam(self, file, p);
        if (isErased) grammarErrorOnTokenAfter(self, file, end, ch(","), 1013);
        else earlyGrammarErrorOnTokenAfter(self, file, end, ch(","), 1013);
      }
      if (isOptional) {
        if (tag !== null) return grammarErrorAt(self, [file, tag.pos, tag.end], 1047, []);
        const end = endOfPat(self, file, parameter.pat);
        return grammarErrorOnTokenAfter(self, file, end, ch("?"), 1047);
      }
      if (exprIdIsSome(parameter.default_)) return earlyGrammarErrorOnNode<PatId>(self, file, parameter.pat, 1048, [], patIdToNode);
    } else if (isOptional) {
      seenOptionalParameter = true;
      // A `?` synthesized from a `@param` tag isn't in the source.
      if (exprIdIsSome(parameter.default_) && (parameter.flags & FLAGS_REPARSED) === 0) {
        return grammarErrorOnNode<PatId>(self, file, parameter.pat, 1015, [], patIdToNode);
      }
    } else if (seenOptionalParameter && exprIdIsNone(parameter.default_)) {
      return grammarErrorOnNode<PatId>(self, file, parameter.pat, 1016, [], patIdToNode);
    }
  }
  return false;
}

/** `checkGrammarArrowFunction` */
function checkGrammarArrowFunction(self: Checker, hir: Pinned<FileInInArena>, file: FileId, func: FnId): boolean {
  const text = cowDeref_U8s(hir.text);
  const f = hir.fns[func];
  if (f.kind !== FnKind.Arrow) return false;
  if (f.typeParams.len === 1) {
    const first = f.typeParams.at(0);
    const path = self.files.module(file).path.pretty;
    // Neither a constraint nor a trailing comma.
    if (typeNodeIdIsNone(hir.typeParams[first].constraint)) {
      const at = skipTrivia(text, hir.typeParams[first].end);
      if (at < text.length && text[at] === ch(">") && (endsWithText(path, ".mts") || endsWithText(path, ".cts")))
        grammarErrorOnNode<TypeParamId>(self, file, first, 7060, [], typeParamIdToNode);
    }
  }
  // `GetECMALineOfPosition` of `equalsGreaterThanToken.Pos()` and of its `End()`.
  const arrow = f.anchor;
  if (!startsWithText(cut(text, Math.min(arrow, text.length)), "=>")) return false;
  let blanks: usize = arrow;
  while (blanks > 0) {
    const c = text[blanks - 1];
    if (!(c === 32 || c === 9)) break;
    blanks--;
  }
  if (lastByteOfTokenBefore(text, blanks) !== null && !(text.length > 0 && text[0] === ch("#"))) return false;
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([skipTriviaBack(text, arrow), arrow]);
  const from = ref.value[0];
  const end = ref.value[1];
  return (
    anyFrom(from, end, i => lineBreakLen(text, i) !== 0) && earlyGrammarErrorAt(self, [file, f.anchor, (f.anchor + 2) >>> 0], 1200, [])
  );
}

/**
 * `checkGrammarForUseStrictSimpleParameterList`, for nodes that satisfy
 * `IsFunctionLikeDeclaration`.
 */
function checkGrammarForUseStrictSimpleParameterList(self: Checker, hir: Pinned<FileInInArena>, file: FileId, func: FnId): boolean {
  const f = hir.fns[func];
  const body = f.body;
  if (body.kind !== FnBodyKind.Block) return false;
  const statements = body.value;
  const at = hir.findUseStrictPrologue(statements);
  if (at >= hir.stmts.length) return false;
  const directive = hir.stmts[at];
  const useStrictDirective = directive.start;
  const useStrictDirective2 = directive.loc.end;
  const from = f.params.start;
  const end = (f.params.start + f.params.len) >>> 0;
  const nonSimpleParameters = pinned(new Vec<u32>(64));
  for (let i = from; i < end; i++) {
    const p = paramIdFrom(i);
    if (!(
      exprIdIsSome(hir.params[p].default_) ||
      hir.pats[hir.params[p].pat].kind.kind !== PatKindTag.Ident ||
      (hir.params[p].flags & FLAGS_REST) !== 0
    ))
      continue;
    nonSimpleParameters.push(p);
  }
  const class_ = functionDirectiveErrorClass(self, file);
  // In a build, where the directive reaches the engine the rule is ECMAScript's, whatever the target.
  const target = self.p.files.options.target;
  const isRuleOfEcmascript = checkerIsInCompileBuild(self, file) && class_ === DiagnosticClass.EarlyError;
  const isAllowedByTarget = !isRuleOfEcmascript && target !== ScriptTarget.None && scriptTargetCmp(target, ScriptTarget.ES2016) < 0;
  if (nonSimpleParameters.length === 0 || isAllowedByTarget) return false;
  const related = pinned(roomyRecords<Reported>(nonSimpleParameters.length));
  const all = nonSimpleParameters.all();
  for (let index = 0; index < all.length; index++) {
    const parameter = all[index];
    const usedHere = pinned(Reported.bare([file, useStrictDirective, useStrictDirective2], 1349));
    const error = sinkError<ParamId>(self, file, parameter, 1346, [], paramIdToNode);
    error.class_ = class_;
    error.addRelatedInfo(usedHere);
    related.push(Reported.bare([file, error.start, error.end], index === 0 ? 1348 : 6204));
  }
  const error = errorWithClass(self, [file, useStrictDirective, useStrictDirective2], 1347, [], class_);
  error.relatedInformation.add(related.all());
  return true;
}

/** `checkGrammarComputedPropertyName` */
export function checkGrammarComputedPropertyName(self: Checker, file: FileId, name: PropKey): boolean {
  if (name.kind !== PropKeyKind.Computed) return false;
  const expression = name.value;
  const hir = checkerHir(self, file);
  const kind = hir.exprs[expression].kind;
  return (
    kind.kind === ExprKindTag.Binary &&
    kind.op === BinOp.Comma &&
    !isParenthesized(hir, expression) &&
    earlyGrammarErrorOnNode<ExprId>(self, file, expression, 1171, [], exprIdToNode)
  );
}

/** `checkGrammarForGenerator` */
export function checkGrammarForGenerator(self: Checker, file: FileId, func: FnId): boolean {
  const hir = checkerHir(self, file);
  const f = hir.fns[func];
  if ((f.flags & FLAGS_GENERATOR) === 0) return false;
  let code: u32;
  if (hir.isAmbient(hir.node<FnId>(func, fnIdToNode))) code = 1221;
  else if (!hasBodyNode(f)) code = 1222;
  else return false;
  const start = asteriskToken(hir, f);
  return start !== null && grammarErrorAt(self, [file, start, (start + 1) >>> 0], code, []);
}

/** `checkGrammarMethod` */
export function checkGrammarMethod(self: Checker, file: FileId, func: FnId): boolean {
  if (checkGrammarFunctionLikeDeclaration(self, file, func)) return true;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const f = hir.fns[func];
  const name = hir.fns[func].namePos;
  const owner = bound.fns[func].owner;
  if (owner.kind !== FnOwnerKind.Member) {
    // In an object literal.
    const data = hir.data(hir.node<FnId>(func, fnIdToNode));
    if (data.kind !== NodeDataKind.Prop) return false;
    const p = data.value;
    const modifiers = fileInModifierList(hir, fileInPropModifiers(hir, p));
    const isOnlyAsync =
      modifiers.length === 1 && equalsModifierKind(modifiers[0].kind, { kind: ModifierKindTag.Keyword, value: FLAGS_ASYNC });
    if (modifiers.length !== 0 && !isOnlyAsync) return earlyGrammarErrorAt(self, [file, hir.props[p].start, 0], 1184, []);
    const postfixToken = hir.props[p].postfixToken;
    if (checkGrammarForInvalidPostfixTokenInObjectLiteral(self, file, postfixToken)) return true;
    if (!hasBodyNode(f)) {
      const end = endOfFn(self, file, func);
      return earlyGrammarErrorAt(self, [file, (end - 1) >>> 0, end], 1005, [{ kind: ArgKind.Bytes, value: letters("{") }]);
    }
    return checkGrammarForGenerator(self, file, func);
  }
  const m = owner.value;
  const item = bound.memberOwner[m];
  let code: u32;
  switch (item.kind) {
    case MemberOwnerKind.Class:
      if (checkGrammarForGenerator(self, file, func)) return true;
      if (isAmbient(hir, f.flags)) code = 1165;
      else if (!hasBodyNode(f)) code = 1168;
      else return false;
      break;
    case MemberOwnerKind.Interface:
      code = 1169;
      break;
    case MemberOwnerKind.TypeLiteral:
      code = 1170;
      break;
    case MemberOwnerKind.None:
      return false;
  }
  return checkGrammarForInvalidDynamicName(self, file, hir.members[m].key, name, code);
}

/** `checkGrammarAccessor` */
export function checkGrammarAccessor(self: Checker, file: FileId, func: FnId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const f = hir.fns[func];
  const owner = bound.fns[func].owner;
  const isInType = owner.kind === FnOwnerKind.Member && bound.memberOwner[owner.value].kind !== MemberOwnerKind.Class;
  const isAbstract = (f.flags & FLAGS_ABSTRACT) !== 0;
  if (!hasBodyNode(f)) {
    if (!isInType && !isAbstract && !hir.isAmbient(hir.node<FnId>(func, fnIdToNode))) {
      const end = endOfFn(self, file, func);
      // 1183, which is reported when the HIR is built.
      return earlyGrammarErrorAt(self, [file, (end - 1) >>> 0, end], 1005, [{ kind: ArgKind.Bytes, value: letters("{") }]);
    }
  } else {
    if (isAbstract) return grammarErrorOnNode<FnId>(self, file, func, 1318, [], fnIdToNode);
    if (isInType) return true;
  }
  const name = hir.withName(hir.node<FnId>(func, fnIdToNode));
  const isGetter = f.kind === FnKind.Getter;
  if (!f.typeParams.isEmpty()) return grammarErrorOnNode<Node>(self, file, name, 1094, [], nodeToNode);
  // `doesAccessorHaveCorrectParameterCount`. `this` isn't in `params`.
  const count = f.params.len + bitOf(paramIdIsSome(f.thisParam));
  if (paramIdIsNone(f.accessorThisParameter()) && count !== bitOf(!isGetter)) {
    const code = isGetter ? 1054 : 1049;
    return earlyGrammarErrorOnNode<Node>(self, file, name, code, [], nodeToNode);
  }
  if (isGetter) return false;
  if (typeNodeIdIsSome(f.ret)) return grammarErrorOnNode<Node>(self, file, name, 1095, [], nodeToNode);
  const at = f.setAccessorValueParameter();
  if (at >= hir.params.length) return false;
  const parameter = hir.params[at];
  if ((parameter.flags & FLAGS_REST) !== 0) {
    const name = hir.pats[parameter.pat].pos;
    // `isErasedSyntax`: in a type, abstract or ambient.
    if (hasBodyNode(f)) return earlyGrammarErrorOnTokenBefore(self, file, name, letters("..."), 1053);
    return grammarErrorOnTokenBefore(self, file, name, letters("..."), 1053);
  }
  if ((parameter.flags & FLAGS_OPTIONAL) !== 0) {
    const end = endOfPat(self, file, parameter.pat);
    return grammarErrorOnTokenAfter(self, file, end, ch("?"), 1051);
  }
  return exprIdIsSome(parameter.default_) && grammarErrorOnNode<Node>(self, file, name, 1052, [], nodeToNode);
}

/** `checkGrammarConstructorTypeParameters`. They're between the name and the `(`. */
export function checkGrammarConstructorTypeParameters(self: Checker, file: FileId, func: FnId): boolean {
  // The reparser reports the ones from `@template` tags, because it has the tags' range.
  const hir = checkerHir(self, file);
  const self2 = hir.fns[func].typeParams;
  const fromStart = self2.start;
  const end = (self2.start + self2.len) >>> 0;
  if (fromStart < end) {
    const first = typeParamIdFrom(fromStart);
    if (fileInIsInJsdoc(hir, hir.typeParams[first].pos)) return true;
  }
  const text = cowDeref_U8s(hir.text);
  const lessThan = skipTrivia(text, endOfTokenAt(self, file, hir.fns[func].namePos));
  if (!(lessThan < text.length && text[lessThan] === ch("<"))) return false;
  const first = skipTrivia(text, lessThan + 1);
  const start = first < text.length && text[first] === ch(">") ? lessThan + 1 : first;
  // The list ends with its last parameter or the comma after that.
  const greaterThan = skipTriviaBack(text, hir.fns[func].anchor) - 1;
  const end2 = Math.max(skipTriviaBack(text, greaterThan), start);
  return grammarErrorAt(self, [file, start >>> 0, end2 >>> 0], 1092, []);
}

/** `checkGrammarConstructorTypeAnnotation` */
export function checkGrammarConstructorTypeAnnotation(self: Checker, file: FileId, func: FnId): boolean {
  const hir = checkerHir(self, file);
  const ret = hir.fns[func].ret;
  if (typeNodeIdIsNone(ret)) return false;
  const start = startOfType(hir, ret);
  const end = endOfTypeNodeFrom(self, file, ret, start);
  return grammarErrorAt(self, [file, start, end], 1093, []);
}

/** `checkGrammarProperty` */
export function checkGrammarProperty(self: Checker, file: FileId, m: MemberId): boolean {
  const hir = checkerHir(self, file);
  const all = cowDeref_U8s(hir.text);
  const member = hir.members[m];
  const name = hir.members[m].namePos;
  const owner = checkerBound(self, file).memberOwner[m];
  // `[a in b]` was meant as a mapped type. `[(a in b)]` is an ordinary name.
  const key = member.key;
  if (key.kind === PropKeyKind.Computed) {
    const key2 = key.value;
    const kind = hir.exprs[key2].kind;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.In && !isParenthesized(hir, key2)) {
      // `node.Parent.Members()`
      let members: Span<MemberId>;
      switch (owner.kind) {
        case MemberOwnerKind.Class: {
          const c = owner.value;
          members = hir.classes[c].members;
          break;
        }
        case MemberOwnerKind.Interface: {
          const i = owner.value;
          members = hir.interfaces[i].members;
          break;
        }
        case MemberOwnerKind.TypeLiteral: {
          const t = owner.value;
          const kind = hir.types[t].kind;
          if (kind.kind === TypeNodeKindTag.Object) members = kind.value;
          else return true;
          break;
        }
        case MemberOwnerKind.None:
          return true;
      }
      return grammarErrorOnNode<MemberId>(self, file, members.at(0), 7061, [], memberIdToNode);
    }
  }
  if (owner.kind === MemberOwnerKind.Class) {
    if (
      equalsPropKey(member.key, { kind: PropKeyKind.Name, value: constructor }) &&
      name < all.length &&
      (all[name] === 34 || all[name] === 39)
    )
      return earlyGrammarErrorOnNode<Node>(self, file, hir.withName(hir.node<MemberId>(m, memberIdToNode)), 18006, [], nodeToNode);
    const holds =
      checkGrammarForInvalidDynamicName(self, file, member.key, name, 1166) ||
      holdsFor(
        FLAGS_ACCESSOR | FLAGS_OPTIONAL,
        other => (member.flags & other) >>> 0 === other && checkGrammarForInvalidPostfixToken(self, file, name, ch("?"), 1276),
      );
    if (holds) return true;
  } else {
    const isInterface = (owner as MemberOwner).kind === MemberOwnerKind.Interface;
    const code = isInterface ? 1169 : 1170;
    if (checkGrammarForInvalidDynamicName(self, file, member.key, name, code)) return true;
    if (exprIdIsSome(member.init)) {
      return grammarErrorAt(self, spanOfInitializer(self, file, member.init, null), isInterface ? 1246 : 1247, []);
    }
  }
  const ambient = isAmbient(hir, member.flags);
  if (ambient) {
    const isReadonly = (member.flags & FLAGS_READONLY) !== 0;
    checkAmbientInitializer(self, file, member.init, member.ty, isReadonly, null);
  }
  if (owner.kind !== MemberOwnerKind.Class || (member.flags & FLAGS_DEFINITE) === 0) return false;
  let code: u32;
  if (exprIdIsSome(member.init)) code = 1263;
  else if (typeNodeIdIsNone(member.ty)) code = 1264;
  else if (ambient || (member.flags & (FLAGS_STATIC | FLAGS_ABSTRACT)) !== 0) code = 1255;
  else return false;
  return checkGrammarForInvalidPostfixToken(self, file, name, ch("!"), code);
}

/** `checkGrammarForInvalidDynamicName` for the name `key` that starts at `name`. */
function checkGrammarForInvalidDynamicName(self: Checker, file: FileId, key: PropKey, name: u32, code: u32): boolean {
  return (
    isInvalidDynamicName(checkerHir(self, file), key, name) &&
    grammarErrorAt(self, [file, name, endOfBracketAt(self, file, name)], code, [])
  );
}

/**
 * `checkAmbientInitializer`. `name` is the position of the variable's name, if it's a plain
 * identifier.
 */
function checkAmbientInitializer(
  self: Checker,
  file: FileId,
  initializer: ExprId,
  typeNode: TypeNodeId,
  isConstOrReadonly: boolean,
  name: u32 | null,
): boolean {
  if (exprIdIsNone(initializer)) return false;
  const at = spanOfInitializer(self, file, initializer, name);
  if (!isConstOrReadonly || typeNodeIdIsSome(typeNode)) return grammarErrorAt(self, at, 1039, []);
  return isInvalidAmbientInitializer(self, file, initializer) && grammarErrorAt(self, at, 1254, []);
}

/** `checkAmbientInitializer`'s `isInvalidInitializer`. */
function isInvalidAmbientInitializer(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  if (isParenthesized(hir, e)) return true;
  const kind = fileInCheckedKind(hir, e);
  arm: {
    switch (kind.kind) {
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.BigInt:
        // `isInitializerBigIntLiteralExpression`
        // `isInitializerSimpleLiteralEnumReference`
        return false;
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Minus) {
          const operand = kind.operand;
          if (hir.exprs[operand].kind.kind === ExprKindTag.BigInt) return isParenthesized(hir, operand);
        }
        break;
      case ExprKindTag.Index: {
        const obj = kind.obj;
        if (!isStringOrNumberLiteralExpression(hir, kind.index) || !isEntityNameExpression(hir, obj)) return true;
        break arm;
      }
      case ExprKindTag.Dot:
        break arm;
    }
    return !isStringOrNumberLiteralExpression(hir, e);
  }
  const ty = typeOfExpr(self, file, e);
  return !isEnumLike(self, ty);
}

/**
 * `GetErrorRangeForNode` for an initializer. `name` is the position of the name of the
 * variable it initializes, if that's a plain identifier (`getAssignedName`).
 */
export function spanOfInitializer(self: Checker, file: FileId, e: ExprId, name: u32 | null): [FileId, u32, u32] {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind === ExprKindTag.Fn && name !== null) {
    const f = kind.value;
    if (hir.fns[f].kind === FnKind.Expr && atomIsNone(hir.fns[f].name) && !isParenthesized(hir, e)) return spanOfToken(self, file, name);
  }
  const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, hir.child(e));
  return [file, start, end];
}

/** `checkGrammarVariableDeclaration`. `listParent` is `node.Parent.Parent.Kind`. */
export function checkGrammarVariableDeclaration(self: Checker, file: FileId, d: VarDeclId, listParent: Kind): boolean {
  const hir = checkerHir(self, file);
  const node = hir.varDecls[d];
  const kind = hir.pats[node.pat].kind;
  const isBindingPattern = kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array;
  const nodeKind = node.kind;
  let keyword: string;
  switch (nodeKind) {
    case VarKind.AwaitUsing:
      keyword = "await using";
      break;
    case VarKind.Using:
      keyword = "using";
      break;
    case VarKind.Const:
      keyword = "const";
      break;
    default:
      keyword = "";
  }
  const kind2 = node.kind;
  const isUsing = kind2 === VarKind.Using || kind2 === VarKind.AwaitUsing;
  if (isBindingPattern && isUsing) {
    return earlyGrammarErrorOnNode<VarDeclId>(self, file, d, 1492, [{ kind: ArgKind.Text, value: keyword }], varDeclIdToNode);
  }
  const ambient = isAmbient(hir, node.flags);
  const name = !isBindingPattern ? hir.pats[node.pat].pos : null;
  if (!(listParent === Kind.ForInStatement || listParent === Kind.ForOfStatement)) {
    if (ambient) {
      const isConstLike = keyword !== "";
      checkAmbientInitializer(self, file, node.init, node.ty, isConstLike, name);
    } else if (exprIdIsNone(node.init)) {
      if (isBindingPattern) return earlyGrammarErrorOnNode<VarDeclId>(self, file, d, 1182, [], varDeclIdToNode);
      if (keyword !== "") {
        return earlyGrammarErrorOnNode<VarDeclId>(self, file, d, 1155, [{ kind: ArgKind.Text, value: keyword }], varDeclIdToNode);
      }
    }
  }
  if (
    (node.flags & FLAGS_DEFINITE) !== 0 &&
    (listParent !== Kind.VariableStatement || typeNodeIdIsNone(node.ty) || exprIdIsSome(node.init) || ambient)
  ) {
    const code = exprIdIsSome(node.init) ? 1263 : typeNodeIdIsNone(node.ty) ? 1264 : 1255;
    const end = name !== null ? endOfName(cowDeref_U8s(hir.text), name) : null;
    if (end === null) return false;
    if (typeNodeIdIsNone(node.ty) && !ambient) return earlyGrammarErrorOnTokenAfter(self, file, end >>> 0, ch("!"), code);
    return grammarErrorOnTokenAfter(self, file, end >>> 0, ch("!"), code);
  }
  if ((node.flags & FLAGS_EXPORT) !== 0 && !ambient && moduleKindCmp(emitModuleFormatOfFile(self, file), ModuleKind.System) < 0)
    checkGrammarForEsModuleMarkerInBindingName(self, file, node.pat);
  const holds =
    node.kind !== VarKind.Var && holdsFor(hir.pats[node.pat].kind, kind => !(kind.kind === PatKindTag.Ident && kind.value !== let_));
  return holds && checkGrammarNamesInLetOrConstDeclarations(self, hir, file, node.pat);
}

/** `checkGrammarForEsModuleMarkerInBindingName` */
function checkGrammarForEsModuleMarkerInBindingName(self: Checker, file: FileId, name: PatId): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.pats[name].kind;
  let elements: Pinned<Vec<PatId>>;
  switch (kind.kind) {
    case PatKindTag.Ident:
      if (kind.value === esModule) return grammarErrorOnNodeSkippedOnNoEmit(self, file, name, 1216, []);
      return false;
    case PatKindTag.Object: {
      const properties = kind.value;
      const from = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      const all = pinned(new Vec<u32>(64));
      all.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) all.push(hir.patProps[patPropIdFrom(i)].value);
      elements = all;
      break;
    }
    case PatKindTag.Array: {
      const elements2 = kind.value;
      const from = elements2.start;
      const end = (elements2.start + elements2.len) >>> 0;
      const all = pinned(new Vec<u32>(64));
      all.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) all.push(hir.patElems[patElemIdFrom(i)].pat);
      elements = all;
      break;
    }
    default:
      return false;
  }
  // In a pattern, only the first named element is checked.
  const it = elements.all().find(item => hir.pats[item].kind.kind !== PatKindTag.Missing) ?? null;
  return it !== null && checkGrammarForEsModuleMarkerInBindingName(self, file, it);
}

/** `checkGrammarNameInLetOrConstDeclarations` */
export function checkGrammarNameInLetOrConstDeclarations(self: Checker, file: FileId, name: PatId): boolean {
  const hir = checkerHir(self, file);
  return checkGrammarNamesInLetOrConstDeclarations(self, hir, file, name);
}

function checkGrammarNamesInLetOrConstDeclarations(self: Checker, hir: Pinned<FileInInArena>, file: FileId, name: PatId): boolean {
  const kind = hir.pats[name].kind;
  switch (kind.kind) {
    case PatKindTag.Ident:
      if (kind.value === let_) return earlyGrammarErrorOnNode<PatId>(self, file, name, 2480, [], patIdToNode);
      break;
    case PatKindTag.Object: {
      const properties = kind.value;
      const from = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      for (let i = from; i < end; i++) {
        const p = patPropIdFrom(i);
        checkGrammarNamesInLetOrConstDeclarations(self, hir, file, hir.patProps[p].value);
      }
      return false;
    }
    case PatKindTag.Array: {
      const elements = kind.value;
      const from = elements.start;
      const end = (elements.start + elements.len) >>> 0;
      for (let i = from; i < end; i++) {
        const e = patElemIdFrom(i);
        checkGrammarNamesInLetOrConstDeclarations(self, hir, file, hir.patElems[e].pat);
      }
      return false;
    }
  }
  return false;
}

/**
 * `GetPropertyNameForPropertyNameNode` for the name `key` at `pos`. Returns `null` for
 * `InternalSymbolNameMissing`.
 */
export function getPropertyNameForPropertyNameNode(self: Checker, file: FileId, key: PropKey, pos: u32): SemaAtom | null {
  const hir = checkerHir(self, file);
  let text: Pinned<Buf>;
  switch (key.kind) {
    case PropKeyKind.Name:
      return key.value;
    case PropKeyKind.Private: {
      const name = key.value;
      text = Buf.of(writtenName(self, name));
      break;
    }
    case PropKeyKind.Computed: {
      const e = key.value;
      if (isSignedNumericLiteral(hir, e)) {
        const kind = hir.exprs[e].kind;
        if (kind.kind !== ExprKindTag.Unary) return null;
        const { op, operand } = kind;
        const kind2 = hir.exprs[operand].kind;
        if (kind2.kind !== ExprKindTag.Number) return null;
        const n = kind2.value;
        const sign = op === UnOp.Minus ? letters("-") : NOTHING;
        const buffer = pinned(numberToString(hir.numbers[n]));
        text = concat(sign, buffer.bytes());
        break;
      }
      return null;
    }
    case PropKeyKind.None:
      if (isPrivateNameAt(hir, pos)) {
        // A name that declares nothing (`getDeclarationName`) isn't stored.
        text = declarationNameAt(self, file, pos);
        break;
      }
      if (isBigintLiteralAt(hir, pos)) {
        text = bigintTokenValue(declarationNameAt(self, file, pos).bytes());
        break;
      }
      return null;
  }
  return atoms(self).intern(text.bytes());
}

/**
 * `getEffectivePropertyNameForPropertyNameNode` for the name of the object literal property
 * `p`.
 */
function getEffectivePropertyNameForPropertyNameNode(self: Checker, file: FileId, p: PropId): SemaAtom | null {
  const property = checkerHir(self, file).props[p];
  const key = property.key;
  const name = getPropertyNameForPropertyNameNode(self, file, key, property.pos);
  if (key.kind !== PropKeyKind.Computed) return name;
  const expression = key.value;
  if (name !== null) return name;
  // `tryGetNameFromType`
  const ty = self.getTypeOfExpression(file, expression);
  return propertyNameOfType(self, ty);
}

/** `checkGrammarObjectLiteralExpression`. */
export function checkGrammarObjectLiteralExpression(
  self: Checker,
  file: FileId,
  node: ExprId,
  properties: Span<PropId>,
  computesTypes: boolean,
): boolean {
  const hir = checkerHir(self, file);
  // The default library's text isn't retained, and nothing is reported for a JSON file.
  // `ImportAttributes` are stored as an object literal but aren't one.
  if (cowDeref_U8s(hir.text).length === 0 || hir.kind === FileKind.Json) return false;
  const list = hir.importAttributes;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  if (all.some(x => x[1] === node)) return false;
  const inDestructuring = isAssignmentTarget(self, file, node);
  // If every name is a literal name and all are distinct, there is nothing to report.
  const literalNames = pinned(new Vec<u32>(64));
  let hasOnlyLiteralNames: boolean = true;
  // For `#a` and `1n`, the key isn't `name.Text()`.
  let hasOtherText: boolean = false;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  for (let i = from; i < end; i++) {
    const prop = hir.props[propIdFrom(i)];
    const key = prop.key;
    if (prop.kind !== PropKind.Spread) {
      switch (key.kind) {
        case PropKeyKind.Name: {
          const name = key.value;
          literalNames.push(name);
          break;
        }
        case PropKeyKind.Computed:
          hasOnlyLiteralNames = false;
          break;
        case PropKeyKind.Private:
        case PropKeyKind.None:
          hasOtherText = true;
          break;
      }
    }
  }
  const names = literalNames.all();
  let hasRepeated = hasOtherText;
  if (!hasRepeated) {
    const n = names.length;
    let holds: boolean;
    switch (n) {
      case 0:
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
      case 6:
      case 7:
      case 8: {
        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, n]);
        const refFrom = ref.value[0];
        const end = ref.value[1];
        holds = anyFrom(refFrom, end, i => {
          const name = names[i];
          return subarray(names, 0, i).includes(name);
        });
        break;
      }
      default:
        holds = pinned(numberRepeated(names)).rows.keys.length !== 0;
    }
    hasRepeated = holds;
  }
  // A computed name is evaluated (`getTypeOfExpression`) even if it's the only name.
  const mayRepeat = !inDestructuring && (!hasOnlyLiteralNames || (properties.len > 1 && hasRepeated));
  // `lateBindMember`
  const container = checkerBound(self, file).symbolOfExpr(node);
  if (computesTypes && mayRepeat && !hasOnlyLiteralNames && properties.len > 1 && symbolIdIsSome(container)) {
    const container2 = self.files.sym(file, container);
    reportConflictsOfLateBoundMembers(self, file, container2, false);
  }
  let hasProtoSetter: boolean = false;
  const seen = pinned(HashMap.default2_3<SemaAtom, typeof OfU32>(OfU32));
  const text = cowDeref_U8s(hir.text);
  const fromStart = properties.start;
  const end2 = (properties.start + properties.len) >>> 0;
  for (let i = fromStart; i < end2; i++) {
    const p = propIdFrom(i);
    const prop = hir.props[p];
    const kind = prop.kind;
    let currentKind: u8;
    switch (kind) {
      case PropKind.Spread:
        // A rest property can't be destructured any further.
        if (inDestructuring && exprIdIsSome(prop.value)) {
          const kind = hir.exprs[prop.value].kind;
          if (kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Object)
            return earlyGrammarErrorOnNode<Node>(self, file, hir.child(prop.value), 2501, [], nodeToNode);
        }
        continue;
      case PropKind.Init:
      case PropKind.Shorthand:
        currentKind = PROPERTY_ASSIGNMENT;
        break;
      case PropKind.Method:
        currentKind = METHOD;
        break;
      case PropKind.Getter:
        currentKind = GET_ACCESSOR;
        break;
      default:
        currentKind = SET_ACCESSOR;
        break;
    }
    if (prop.key.kind === PropKeyKind.Computed) checkGrammarComputedPropertyName(self, file, prop.key);
    // The `=` of `{ a = 1 }`, which only a destructuring assignment can have.
    if (!inDestructuring && prop.kind === PropKind.Shorthand && exprIdIsSome(prop.value)) {
      const kind = hir.exprs[prop.value].kind;
      if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
        const start = equalsTokenAfterName(text, prop.pos);
        if (start !== null) earlyGrammarErrorAt(self, [file, start, (start + 1) >>> 0], 1312, []);
      }
    }
    // Outside a class the key of `#a` is `PropKey.None`.
    const at = prop.pos;
    if (at < text.length && text[at] === ch("#")) earlyGrammarErrorAt(self, spanOfToken(self, file, prop.pos), 18016, []);
    // "Modifiers are never allowed on properties except for 'async' on a method
    // declaration"
    const list = hir.modifiersOfProps;
    if ((list !== null ? list.all() : []).length !== 0) {
      for (const modifier of fileInModifierList(hir, fileInPropModifiers(hir, p))) {
        const kind = modifier.kind;
        if (kind.kind === ModifierKindTag.Keyword) {
          const keyword = kind.value;
          if (keyword !== FLAGS_ASYNC || prop.kind !== PropKind.Method) {
            const text: Arg = { kind: ArgKind.Text, value: modifierText(keyword) };
            earlyGrammarErrorAt(self, [file, modifier.pos, 0], 1042, [text]);
          }
        }
      }
    }
    // `checkGrammarForInvalidExclamationToken`, `checkGrammarForInvalidQuestionMark`
    if (currentKind === PROPERTY_ASSIGNMENT) {
      checkGrammarForInvalidPostfixTokenInObjectLiteral(self, file, prop.postfixToken);
      // `addErrorOrSuggestion`: a file with parse errors has this one too.
      if (prop.key.kind === PropKeyKind.None && isBigintLiteralAt(hir, prop.pos)) errorAt(self, [file, prop.pos, 0], 1539, []);
    }
    if (!mayRepeat) continue;
    let repeatsProtoSetter = isProtoSetter(prop);
    if (repeatsProtoSetter) {
      const old = hasProtoSetter;
      hasProtoSetter = true;
      repeatsProtoSetter = old;
    }
    // TypeScript's rule asks for the types of computed names, and returns at 1118 and 1119.
    if (!computesTypes) {
      if (repeatsProtoSetter)
        earlyGrammarErrorOnNode<Node>(self, file, hir.withName(hir.node<PropId>(p, propIdToNode)), 1117, [], nodeToNode);
      continue;
    }
    const effectiveName = getEffectivePropertyNameForPropertyNameNode(self, file, p);
    if (effectiveName === null) continue;
    const entry = seen.entry(effectiveName);
    if (entry.kind === EntryKind.Vacant) {
      const vacant = entry.value;
      vacant.rows.add(vacant.hash, vacant.key, currentKind);
      continue;
    }
    const occupied = entry.value;
    const occupiedAt = occupied.at;
    const existing: Aim<u8> = new ToPlace<u8>(
      () => occupied.rows.values.room[occupiedAt],
      x => {
        occupied.rows.values.room[occupiedAt] = x;
      },
    );
    const name = hir.withName(hir.node<PropId>(p, propIdToNode));
    if ((currentKind & aimed<u8>(existing) & METHOD) !== 0) {
      const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, name);
      const text = pinned(sourceText(self, file, start, end));
      grammarErrorAt(self, [file, start, end], 2300, [{ kind: ArgKind.Bytes, value: text.bytes() }]);
    } else if ((currentKind & aimed<u8>(existing) & PROPERTY_ASSIGNMENT) !== 0) {
      if (repeatsProtoSetter) earlyGrammarErrorOnNode<Node>(self, file, name, 1117, [], nodeToNode);
      else grammarErrorOnNode<Node>(self, file, name, 1117, [], nodeToNode);
    } else if ((currentKind & GET_OR_SET_ACCESSOR) !== 0 && (aimed<u8>(existing) & GET_OR_SET_ACCESSOR) !== 0) {
      if (aimed<u8>(existing) === GET_OR_SET_ACCESSOR || currentKind === aimed<u8>(existing))
        return grammarErrorOnNode<Node>(self, file, name, 1118, [], nodeToNode);
      aim<u8>(existing, aimed<u8>(existing) | currentKind);
    } else {
      return grammarErrorOnNode<Node>(self, file, name, 1119, [], nodeToNode);
    }
  }
  return false;
}

/** `NodeFlagsAmbient` for a declaration with `flags`. Every node in a declaration file has it. */
function isAmbient(hir: Pinned<FileInInArena>, flags: Flags): boolean {
  "use inline";
  return (flags & FLAGS_AMBIENT) !== 0 || hir.kind === FileKind.Declaration;
}

/** `isInitializerStringOrNumberLiteralExpression` */
function isStringOrNumberLiteralExpression(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  const holds =
    !isParenthesized(hir, e) &&
    (isStringOrNumericLiteralLike(hir, e) ||
      (isSignedNumericLiteral(hir, e) && holdsFor(hir.exprs[e].kind, kind => kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus)));
  return holds;
}

/**
 * `checkGrammarForInvalidDynamicName`. True for a computed name that's neither a literal nor
 * `a.b.c`. Whether an `a.b.c` name can be bound (`isLateBindableName`) doesn't matter here. `name`
 * is the start of the name.
 */
function isInvalidDynamicName(hir: Pinned<FileInInArena>, key: PropKey, name: u32): boolean {
  const text = cowDeref_U8s(hir.text);
  if (!(name < text.length && text[name] === ch("["))) return false;
  // An expression that starts with a parenthesis is neither.
  const literal = skipTrivia(text, name + 1);
  if (literal < text.length && text[literal] === ch("(")) return true;
  switch (key.kind) {
    case PropKeyKind.Computed: {
      const e = key.value;
      return isDynamicName(hir, e) && !isEntityNameExpression(hir, e);
    }
    case PropKeyKind.Name: {
      // `["a" as T]`, `["a"!]` and `[0 satisfies T]` are stored as the literal, which isn't the
      // whole name.
      const after = skipTrivia(text, tokenEnd(text, literal, false));
      if (literal < text.length && (text[literal] === 34 || text[literal] === 39 || text[literal] === 96))
        return !(after < text.length && text[after] === ch("]"));
      return (
        (after < text.length && text[after] === ch("!")) ||
        isWordAt(text, after, letters("as")) ||
        isWordAt(text, after, letters("satisfies"))
      );
    }
    case PropKeyKind.Private:
    case PropKeyKind.None:
      return false;
  }
}

/** `TypeFlagsEnumLike`: an enum member or an enum. */
function isEnumLike(c: Checker, ty: TypeId): boolean {
  const data2 = data(c, ty);
  if (data2.it.kind === TypeDataKind.EnumLit || data2.it.kind === TypeDataKind.Enum) return true;
  if (data2.it.kind === TypeDataKind.Union) {
    const parts = data2.it.value;
    const data3 = data(c, parts[0]);
    if (data3.it.kind === TypeDataKind.EnumLit) return enumTypeOfMember(c, data3.it.member) === ty;
    return false;
  }
  return false;
}

function lastByteOfTokenBefore(text: Bytes, end: usize): u8 | null {
  "use inline";
  if (end < 1) return null;
  const at = end - 1;
  if (at >= text.length) return null;
  const last = text[at];
  return isAsciiGraphic(last) && last !== ch("/") ? last : null;
}

/**
 * `BodyData().AsteriskToken` of the generator `f`. It precedes a method's name, and follows the
 * `function` keyword, which only modifiers precede.
 */
function asteriskToken(hir: Pinned<FileInInArena>, f: Func): u32 | null {
  const text = cowDeref_U8s(hir.text);
  if (f.kind === FnKind.Method) return startOfTokenBefore(text, f.namePos, letters("*"));
  let at: usize = f.start;
  while (!isWordAt(text, at, letters("function"))) {
    const modifier = spansWordAt(text, at);
    if (modifier.length === 0) return null;
    at = skipTrivia(text, at + modifier.length);
  }
  const asterisk = skipTrivia(text, at + 8);
  return asterisk < text.length && text[asterisk] === ch("*") ? asterisk >>> 0 : null;
}

/**
 * Returns the end of the property or variable name that starts at `start`: an identifier, a
 * string, a number, or brackets. Returns `null` if it isn't recognized.
 */
function endOfName(text: Bytes, start: usize): usize | null {
  "use inline";
  if (start >= text.length) return null;
  if (text[start] === ch("[")) return endOfBrackets(text, start);
  return tokenEnd(text, start, false);
}

/**
 * Returns the start of the `=` in the shorthand property `name = initializer`. A `?` or `!` may
 * follow the name.
 */
function equalsTokenAfterName(text: Bytes, name: u32): u32 | null {
  const end = endOfName(text, name);
  if (end === null) return null;
  let at: usize = skipTrivia(text, end);
  if (at < text.length && (text[at] === 63 || text[at] === 33)) at = skipTrivia(text, at + 1);
  return at < text.length && text[at] === ch("=") ? at >>> 0 : null;
}

/** `IsIterationStatement` */
function isIterationStatement(hir: Pinned<FileInInArena>, s: StmtId, lookInLabeledStatements: boolean): boolean {
  while (lookInLabeledStatements) {
    const kind = hir.stmts[s].kind;
    if (kind.kind !== StmtKindTag.Labeled) break;
    s = kind.body;
  }
  return kindIsIterationStatement(hir.withKind(hir.node<StmtId>(s, stmtIdToNode)));
}
