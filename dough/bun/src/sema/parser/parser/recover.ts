"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, startsWith, startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, isSameList, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { indexOfAny } from "../../../bun-core/string/immutable.ts";
import { ATOM_NONE, type SemaAtom, empty, numberToString } from "../../atom.ts";
import { distanceOfCandidate, runesOf } from "../../check/regexp-scanner.ts";
import {
  DIAGNOSTIC_NO_LENGTH,
  Diagnostic,
  DiagnosticKind,
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  type StmtId,
  fileInTemplateOf_Growable,
} from "../../hir.ts";
import { bigintTokenValue } from "../../json.ts";
import { Rejection } from "../index.ts";
import type { Parser } from "./expr.ts";
import {
  AWAIT,
  type Checkpoint,
  FirstParseStage,
  TOP_LEVEL,
  canParseSemicolon,
  discardNodes,
  enterContext,
  fail,
  firstParseIsOff,
  hasContext,
  hasFailed,
  isBindingIdentifier,
  isIdentifier,
  lookAhead,
  lookAhead2,
  next,
  parserCheckpoint,
  peek,
  recovers,
  reject,
  report,
  rollback,
} from "./index.ts";
import { emptyParenthesesLikeOxc, importWithoutCallLikeOxc, isNameInTypeForOxc } from "./oxc.ts";
import { flagEarlyError } from "./runtime-syntax.ts";
import { isLiteralPropertyName, isStartOfDeclaration, parserStatement } from "./stmt.ts";
import { isHeritageElement, isStartOfParameter, isStartOfType } from "./ty.ts";
import { TokenT, tCmp, tIsIdentifierOrKeyword, tIsModifier, tIsReservedWord, tText } from "../token.ts";
import { anyFrom } from "../../../../rust/lists.ts";

const KEYWORD_SUGGESTIONS_TABLE: Lasting<Bytes[]> = [
  letters("abstract"),
  letters("accessor"),
  letters("any"),
  letters("asserts"),
  letters("assert"),
  letters("bigint"),
  letters("boolean"),
  letters("break"),
  letters("case"),
  letters("catch"),
  letters("class"),
  letters("continue"),
  letters("const"),
  letters("constructor"),
  letters("debugger"),
  letters("declare"),
  letters("default"),
  letters("defer"),
  letters("delete"),
  letters("else"),
  letters("enum"),
  letters("export"),
  letters("extends"),
  letters("false"),
  letters("finally"),
  letters("for"),
  letters("from"),
  letters("function"),
  letters("get"),
  letters("immediate"),
  letters("implements"),
  letters("import"),
  letters("infer"),
  letters("instanceof"),
  letters("interface"),
  letters("intrinsic"),
  letters("keyof"),
  letters("let"),
  letters("module"),
  letters("namespace"),
  letters("never"),
  letters("new"),
  letters("null"),
  letters("number"),
  letters("object"),
  letters("package"),
  letters("private"),
  letters("protected"),
  letters("public"),
  letters("override"),
  letters("out"),
  letters("readonly"),
  letters("require"),
  letters("global"),
  letters("return"),
  letters("satisfies"),
  letters("set"),
  letters("static"),
  letters("string"),
  letters("super"),
  letters("switch"),
  letters("symbol"),
  letters("this"),
  letters("throw"),
  letters("true"),
  letters("try"),
  letters("type"),
  letters("typeof"),
  letters("undefined"),
  letters("unique"),
  letters("unknown"),
  letters("using"),
  letters("var"),
  letters("void"),
  letters("while"),
  letters("with"),
  letters("yield"),
  letters("async"),
  letters("await"),
];

/** `GetViableKeywordSuggestions`: TypeScript's keywords longer than two letters. */
const KEYWORD_SUGGESTIONS: Lasting<Bytes[]> = KEYWORD_SUGGESTIONS_TABLE;

/**
 * `parseErrorForMissingSemicolonAfter`'s suggestion for `word` (`GetSpellingSuggestionForStrings`,
 * `getSpaceSuggestion`).
 */
function keywordSuggestion(word: Bytes): Pinned<Buf> | null {
  "use cold";
  const nameRunes = pinned(runesOf(word));
  let bestDistance: number = Math.floor(+(nameRunes.length * 0.4)) + 0.9;
  let best: Bytes | null = null;
  for (const candidate of KEYWORD_SUGGESTIONS) {
    const distance = distanceOfCandidate([word, nameRunes.all()], candidate, bestDistance);
    if (distance === null) continue;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    } else {
      if (best === null || orderOfBytes(candidate, best) < 0) best = candidate;
    }
  }
  if (best !== null) return Buf.of(best);
  let keyword2: Bytes | null = null;
  for (const item of KEYWORD_SUGGESTIONS) {
    if (word.length > item.length + 2 && startsWith(word, item)) {
      keyword2 = item;
      break;
    }
  }
  return keyword2 !== null ? concat(keyword2, letters(" "), cut(word, keyword2.length)) : null;
}

/** `ParsingContext` */
export const enum ListKind {
  SourceElements,
  BlockStatements,
  SwitchClauses,
  SwitchClauseStatements,
  TypeMembers,
  ClassMembers,
  EnumMembers,
  HeritageClauseElement,
  VariableDeclarations,
  ObjectBindingElements,
  ArrayBindingElements,
  ArgumentExpressions,
  ObjectLiteralMembers,
  ArrayLiteralMembers,
  Parameters,
  TypeParameters,
  TypeArguments,
  TupleElementTypes,
  HeritageClauses,
  ImportOrExportSpecifiers,
  ImportAttributes,
  JsxAttributes,
  JsxChildren,
}

const ALL_LISTS: Lasting<ListKind[]> = [
  ListKind.SourceElements,
  ListKind.BlockStatements,
  ListKind.SwitchClauses,
  ListKind.SwitchClauseStatements,
  ListKind.TypeMembers,
  ListKind.ClassMembers,
  ListKind.EnumMembers,
  ListKind.HeritageClauseElement,
  ListKind.VariableDeclarations,
  ListKind.ObjectBindingElements,
  ListKind.ArrayBindingElements,
  ListKind.ArgumentExpressions,
  ListKind.ObjectLiteralMembers,
  ListKind.ArrayLiteralMembers,
  ListKind.Parameters,
  ListKind.TypeParameters,
  ListKind.TypeArguments,
  ListKind.TupleElementTypes,
  ListKind.HeritageClauses,
  ListKind.ImportOrExportSpecifiers,
  ListKind.ImportAttributes,
  ListKind.JsxAttributes,
  ListKind.JsxChildren,
];

const ALL_LISTS_AT_HAND: Inline<Lasting<ListKind[]>, 23> = ALL_LISTS.slice();

/** How a list's loop treats the token it sees before an element. */
const enum ListStep {
  /** It starts an element. */
  Element,
  /** It was reported and skipped. Look at the next token. */
  Skipped,
  /** The list ends before it. */
  Over,
}

/** oxc's name for `token`, whose source text is `text`, as in "Expected `,` but found `Identifier`". */
export function oxcTokenName(token: TokenT, text: Bytes): Buf {
  "use noinline";
  const number =
    text.length >= 2 && text[0] === ch("0") && (text[1] === ch("x") || text[1] === ch("X"))
      ? letters("hex")
      : text.length >= 2 && text[0] === ch("0") && (text[1] === ch("b") || text[1] === ch("B"))
        ? letters("binary")
        : text.length >= 2 && text[0] === ch("0") && (text[1] === ch("o") || text[1] === ch("O"))
          ? letters("octal")
          : text.length >= 2 && text[0] === ch("0") && token === TokenT.Number && indexOfAny(text, letters("89.eE")) === null
            ? letters("octal")
            : indexOfAny(text, letters(".eE")) !== null
              ? letters("float")
              : letters("decimal");
  switch (token) {
    case TokenT.Eof:
      return Buf.ofText("EOF");
    case TokenT.String:
      return Buf.ofText("string");
    case TokenT.Number:
      return Buf.of(number);
    case TokenT.BigInt:
      return concat(number, letters(" bigint"));
    case TokenT.NoSubstitutionTemplate:
      return Buf.ofText("${}");
    case TokenT.TemplateHead:
      return Buf.ofText("${");
    case TokenT.PrivateIdentifier:
      return Buf.ofText("#identifier");
    case TokenT.Identifier:
      if (isText(text, "target") || isText(text, "meta") || isText(text, "source")) return Buf.of(text);
      // oxc's lexer splits tokens that start with `>`.
      return Buf.ofText("Identifier");
  }
  if (startsWithText(text, ">")) return Buf.ofText(">");
  // Only oxc's lexer treats these as keywords.
  return Buf.of(text);
}

/** `parseErrorAtRange`. Without recovery: `fail`. */
export function error<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  code: u32,
  at: [u32, u32],
  args: Lasting<Bytes[]>,
): void {
  "use cold";
  if (!recovers(self)) {
    fail(self);
    return;
  }
  // A loop that doesn't handle recovery yet can get stuck on one token forever. The limit is
  // high because unclosed nesting reports one error per level at the same token.
  if (self.errorsAt[0] === self.lx.start) self.errorsAt = [self.errorsAt[0], (self.errorsAt[1] + 1) >>> 0];
  else self.errorsAt = [self.lx.start, 0];
  if (self.errorsAt[1] > 0x20000) {
    reject(self, Rejection.Unsupported);
    return;
  }
  takeScannerErrors(self);
  addError(self, pinned(Diagnostic.new(DiagnosticKind.Parse, at, code, args)));
}

/** The tail of `parseErrorAtRange`. */
function addError<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, error: Pinned<Diagnostic>): void {
  // "Don't report another error if it would just be at the same location as the last error"
  const all = self.f.diagnostics.all();
  let last: Pinned<Diagnostic> | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const item = all[i];
    if (item.kind === DiagnosticKind.Parse) {
      last = item;
      break;
    }
  }
  if (last === null || last.start !== error.start) self.f.diagnostics.push(error);
}

/**
 * `parseToplevelStatement`. `parsePropertyName` restores `statementHasAwaitIdentifier`, so an `await` in a
 * property name stays a name and doesn't trigger a reparse. `parseBindingIdentifier` restores it too, which
 * matters for the first parameter of `(await) => {}`. Any other `await` identifier makes `reparseTopLevelAwait`
 * reparse the whole statement in the await context.
 */
export function topLevelStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  "use cold";
  switch (self.firstParse.stage) {
    case FirstParseStage.Off:
      break;
    case FirstParseStage.Recorded:
      return statementOfFirstParse(self);
    default:
      return statementBesideFirstParse(self);
  }
  self.hasAwaitInName = false;
  self.hasAwaitIdentifier = false;
  const before = pinned(parserCheckpoint(self));
  const { hasPlainTopLevelAwait: hadPlainAwait, reparsesRestOfFile: reparsedRest } = self;
  self.usedListOfFile = false as boolean;
  self.notArrows.length = 0;
  // A script isn't reparsed: `fileOf` parses it without the await context.
  self.isReparsePossible = hasContext(self, AWAIT) && !self.options.dialect.oxc;
  const statement = parserStatement(self);
  if (self.hasAwaitIdentifier && self.options.isModuleOrScript && !hadPlainAwait && !reparsedRest && !self.f.hasModuleSyntax) {
    const statement2 = firstReadingOfOxc(self, before, statement);
    if (statement2 !== null) return statement2;
  }
  const isDifferentInReparse = self.hasAwaitInName || (self.usedListOfFile && self.isReparsePossible);
  if (!(isDifferentInReparse && self.hasAwaitIdentifier) || hasFailed(self)) return statement;
  rollback(self, before);
  self.isInReparse = self.isReparsePossible;
  self.recoveryHitAwait = false;
  self.namesAreInAwaitContext = self.hasAwaitInName as boolean;
  const statement2 = parserStatement(self);
  self.isInReparse = false;
  self.namesAreInAwaitContext = false;
  self.hasTopLevelAwait ||= self.isReparsePossible;
  return statement2;
}

/**
 * Call after `statement`, which starts at `before` and has an `await` that could be a name, in a file that could
 * still be a script. oxc first parses such an `await` as a name and reports the errors of that parse. It only
 * tries `await` as an operator once it's through the whole file.
 */
function firstReadingOfOxc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  before: Pinned<Checkpoint>,
  statement: StmtId,
): StmtId | null {
  "use cold";
  takeScannerErrors(self);
  const diagnosticsBefore = before.file.diagnostics;
  const newDiagnostics: Lasting<Diagnostic[]> =
    diagnosticsBefore <= self.f.diagnostics.length ? subarray(self.f.diagnostics.room, diagnosticsBefore, self.f.diagnostics.length) : [];
  const second = pinned(new Records<Diagnostic>());
  for (const newDiagnostic of newDiagnostics) {
    const kind = newDiagnostic.kind;
    if (!(kind === DiagnosticKind.Parse || kind === DiagnosticKind.OxcFatal)) continue;
    second.push(newDiagnostic.clone());
  }
  if (statement >= self.f.stmts.length) return null;
  const start = self.f.stmts.room[statement].start;
  const diagnostics = second.all();
  const holds =
    !diagnostics.some(x => x.kind === DiagnosticKind.Parse) ||
    hasFailed(self) ||
    self.f.exprs.all().some(item => item.pos < start && item.kind.kind === ExprKindTag.ImportMeta);
  if (holds) return null;
  rollback(self, before);
  self.hasPlainTopLevelAwait = false;
  self.hasAwaitInStatement = false;
  self.recoveryHitAwait = false;
  self.reparsesRestOfFile = false;
  const saved = enterContext(self, 0, AWAIT);
  const statement2 = parserStatement(self);
  self.context = saved;
  takeScannerErrors(self);
  // Makes `fileOf` try parsing the file as a script.
  self.hasTopLevelAwait = true;
  const newDiagnostics2: Lasting<Diagnostic[]> =
    diagnosticsBefore <= self.f.diagnostics.length ? subarray(self.f.diagnostics.room, diagnosticsBefore, self.f.diagnostics.length) : [];
  if (!newDiagnostics2.some(x => x.kind === DiagnosticKind.Parse)) {
    const end = self.lx.fullStart;
    const found = pinned(Diagnostic.new(DiagnosticKind.OxcSecondReading, [start, end], 0, []));
    found.related.become(second);
    self.f.diagnostics.push(found);
  }
  return statement2;
}

/** `parseToplevelStatement` */
function statementOfFirstParse<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  self.hasAwaitIdentifier = false as boolean;
  self.namesAreInAwaitContext = true;
  const start = self.lx.fullStart;
  const statement = parserStatement(self);
  const index = self.firstParse.statements.length;
  self.firstParse.statements.push([start, self.lx.fullStart]);
  if (self.hasAwaitIdentifier) {
    const last = self.firstParse.spans.length - 1;
    if (self.firstParse.spans.length > 0 && self.firstParse.spans.room[last][1] === index) {
      self.firstParse.spans.room[last] = [self.firstParse.spans.room[last][0], index + 1];
    } else {
      self.firstParse.spans.push([index, index + 1]);
    }
  }
  return statement;
}

/** What `parse` reads doesn't change `statementHasAwaitIdentifier`. */
export function outsideAwaitNames<GENERAL extends boolean, COMMENTS extends boolean, R>(
  self: Parser<GENERAL, COMMENTS>,
  parse: (a: Parser<GENERAL, COMMENTS>) => R,
): R {
  "use inline";
  const saved = self.hasAwaitIdentifier;
  const parsed = parse(self);
  if (!firstParseIsOff(self)) self.hasAwaitIdentifier = saved;
  return parsed;
}

/** Moves to the next statement of the first parse or of `reparseTopLevelAwait`. Returns false at the end. */
function moveBesideFirstParse<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  if (self.firstParse.isInSpan) return self.lx.token !== TokenT.Eof;
  const first = self.firstParse;
  const at = first.after;
  if (!(at < first.statements.length)) {
    skipTo(self, self.f.sourceLen);
    return false;
  }
  const start = first.statements.room[at][0];
  const firstAt = first.next;
  const span: [usize, usize] | null = firstAt < first.spans.length ? first.spans.room[firstAt] : null;
  if (span !== null && span[0] === first.after) {
    const after = span[1];
    enterSpan(self, start, after);
  } else if (start !== self.lx.fullStart) {
    skipTo(self, start);
    self.f.afterSkipped.push(self.lx.start);
  }
  return true;
}

/** `scanError`: moves the scanner's errors into the parser's diagnostics, ahead of the parser's next error. */
export function takeScannerErrors<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use inline";
  if (self.general && self.lx.errors.length !== 0) takeScannerErrorsSlow(self);
}

function takeScannerErrorsSlow<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  for (const item of self.lx.takeErrors().all()) addError(self, item);
}

/** The span starts at `start`, and `after` is the index of the statement behind it. */
function enterSpan<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, start: u32, after: usize): void {
  const first = self.firstParse;
  const at = first.copied;
  const copied: Lasting<Diagnostic[]> = first.errorsFrom(at < first.statements.length ? first.statements.room[at][0] : null);
  for (const item of copied) {
    if (!(item.start < start)) break;
    self.f.diagnostics.push(item.clone());
  }
  skipTo(self, start);
  self.firstParse.after = after;
  self.firstParse.isInSpan = true;
}

/** The token is a word with an escape. It's used as a name, so drop the error it would get as a keyword. */
export function discardEscapedKeywordError<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  const at = self.lx.start;
  if (recovers(self) && !self.lx.discardEscapedKeywordError()) self.f.diagnostics.retain(it => it.code !== 1260 || it.start !== at);
}

/**
 * Moves to the token whose full start is `pos`. The first parse skipped the tokens up to it, but not the directives
 * in the comments between them.
 */
function skipTo<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, pos: u32): void {
  while (self.lx.fullStart < pos && self.lx.token !== TokenT.Eof) {
    next(self);
  }
  pinned(self.lx.takeErrors());
  self.lx.seek(pos);
}

/** `parseErrorAtCurrentToken` */
export function errorAtToken<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  code: u32,
  args: Lasting<Bytes[]>,
): void {
  "use cold";
  error(self, code, rangeOfToken(self), args);
}

function leaveSpan<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use inline";
  const first = self.firstParse;
  first.isInSpan = false;
  first.next++;
  first.copied = first.after;
  takeScannerErrors(self);
}

/** `TokenRange()`, as the range of a diagnostic. */
export function rangeOfToken<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): [u32, u32] {
  "use inline";
  if (self.lx.start === self.lx.end) return [self.lx.start, DIAGNOSTIC_NO_LENGTH];
  return [self.lx.start, self.lx.end];
}

/** A statement of the first parse, or one of `reparseTopLevelAwait` */
function statementBesideFirstParse<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  self.isReparsePossible = false;
  self.namesAreInAwaitContext = true;
  if (!self.firstParse.isInSpan) {
    const errors = self.f.diagnostics.length;
    const saved = enterContext(self, 0, AWAIT);
    const statement = parserStatement(self);
    self.context = saved;
    takeScannerErrors(self);
    const x = Math.min(errors, self.f.diagnostics.length);
    const others = pinned(self.f.diagnostics.splitOff(x));
    for (const other of others.all()) {
      if (other.kind === DiagnosticKind.Parse) continue;
      self.f.diagnostics.push(other);
    }
    self.firstParse.after++;
    return statement;
  }
  return reparsedStatement(self);
}

/** `parseExpected`, when the current token isn't `token`. */
export function expected<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, token: TokenT): void {
  "use cold";
  expectedInList(self, token, NOTHING);
}

/**
 * Like `expected`. For oxc the diagnostic also carries oxc's name for the current token and, after a list element,
 * the list's closing token: "Expected `,` or `)` but found `Identifier`".
 */
function expectedInList<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  token: TokenT,
  closer: Bytes,
): void {
  if (!self.options.dialect.oxc) {
    errorAtToken(self, 1005, [tText(token)]);
    return;
  }
  const found = pinned(oxcTokenName(self.lx.token, self.lx.text()));
  if (closer.length === 0) {
    errorAtToken(self, 1005, [tText(token), found.bytes()]);
    return;
  }
  errorAtToken(self, 1005, [tText(token), found.bytes(), closer]);
}

function reparsedStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  const start = self.lx.fullStart;
  self.isInReparse = true as boolean;
  self.recoveryHitAwait = false;
  const statement = parserStatement(self);
  self.isInReparse = false;
  self.reparsesRestOfFile = false;
  self.hasTopLevelAwait = true;
  const end = self.lx.fullStart;
  if (end === start) next(self);
  const first = self.firstParse;
  if (first.after < first.statements.length) {
    const at = first.after - 1;
    const last = at < first.statements.length ? first.statements.room[at][1] : 0;
    if (end === last) {
      leaveSpan(self);
    } else if (end > last) {
      // This read a part of the next statement.
      first.next++;
      const at = first.next;
      const next: [usize, usize] | null = at < first.spans.length ? first.spans.room[at] : null;
      first.after = next !== null ? next[1] : first.statements.length;
    }
  }
  return statement;
}

/** `parseExpectedMatchingBrackets`, when the current token isn't `close`. */
export function unmatched<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  given: [TokenT, TokenT],
  openAt: u32 | null,
): void {
  "use cold";
  const [open, close] = given;
  // Otherwise a scanner error could be mistaken for the error reported here.
  takeScannerErrors(self);
  const before = self.f.diagnostics.length;
  expected(self, close);
  if (openAt !== null && self.f.diagnostics.length > before) {
    const last = self.f.diagnostics.length - 1;
    if (self.f.diagnostics.length > 0) {
      const error = self.f.diagnostics.room[last];
      const texts = tText(open);
      const texts2 = tText(close);
      error.related.push(Diagnostic.new(DiagnosticKind.Parse, [openAt, DIAGNOSTIC_NO_LENGTH], 1007, [texts, texts2]));
    }
  }
}

/**
 * For places where TypeScript's parser reports nothing and leaves the token to its caller.
 * Some caller will report the token, so without recovery the parse fails right here.
 */
export function failUnlessRecovering<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use inline";
  if (!recovers(self)) fail(self);
}

/**
 * The reparse of a span that read all the rest doesn't end `reparseTopLevelAwait`: spans that it read a part of
 * are reparsed again. Their statements are in the tree already.
 */
function reparseSpansBehindEnd<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  if (!self.firstParse.isInSpan) return;
  leaveSpan(self);
  for (;;) {
    const at = self.firstParse.next;
    if (!(at < self.firstParse.spans.length)) break;
    const index = self.firstParse.spans.room[at][0];
    const after = self.firstParse.spans.room[at][1];
    if (!(index < self.firstParse.statements.length)) break;
    const start = self.firstParse.statements.room[index][0];
    const before = pinned(parserCheckpoint(self));
    enterSpan(self, start, after);
    while (self.firstParse.isInSpan && self.lx.token !== TokenT.Eof && !hasFailed(self)) {
      reparsedStatement(self);
    }
    if (self.firstParse.isInSpan as boolean) leaveSpan(self);
    self.s.truncate(before.stacks);
    discardNodes(self, before);
  }
  self.lx.seek(self.f.sourceLen);
}

/** `parseErrorAtRange`, for text that's parsed normally despite the error. Without recovery: `report`. */
export function errorAndContinue<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  code: u32,
  at: [u32, u32],
): void {
  "use cold";
  if (recovers(self)) {
    error(self, code, at, []);
    return;
  }
  report(self);
}

/**
 * `createIdentifierWithDiagnostic`, at a token the caller doesn't accept as an identifier.
 * Returns the placeholder name and the token's start. `code`: `diagnosticMessage`, or 0.
 * `codeOfPrivateName`: `privateIdentifierDiagnosticMessage`, or 0.
 */
export function missingIdentifier<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  code: u32,
  codeOfPrivateName: u32,
): [SemaAtom, u32] {
  "use cold";
  if (!recovers(self)) {
    fail(self);
    return [ATOM_NONE, self.lx.start];
  }
  if (self.lx.token === TokenT.PrivateIdentifier) {
    const code = codeOfPrivateName === 0 ? 18016 : codeOfPrivateName;
    errorAtToken(self, code, []);
    const { atom: name, start: name2 } = self.lx;
    next(self);
    return [name, name2];
  }
  // "Only for end of file because the error gets reported incorrectly on embedded script tags."
  const at: [u32, u32] = (self.lx.token as TokenT) === TokenT.Eof ? [self.lx.fullStart, DIAGNOSTIC_NO_LENGTH] : rangeOfToken(self);
  const word = self.lx.text();
  if (code === 0 && tIsReservedWord(self.lx.token)) error(self, 1359, at, [word]);
  else if (code === 0) error(self, 1003, at, []);
  else error(self, code, at, []);
  return [empty, self.lx.start];
}

/** `SortAndDeduplicateDiagnostics`, after the sort: an error of the first parse can also be one of the reparse. */
export function dropErrorsOfBothParses<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  const errors = pinned(self.f.diagnostics.taken());
  for (const error of errors.all()) {
    const { start: at, code: at2 } = error;
    const diagnostics = self.f.diagnostics.all();
    let found: boolean = false;
    for (let i = diagnostics.length - 1; i >= 0; i--) {
      const it = diagnostics[i];
      if (!(it.start === at && it.code === at2)) break;
      if (it.kind === error.kind && it.end === error.end && isSameList(it.args, error.args, (x, y) => isSame(x, y))) {
        found = true;
        break;
      }
    }
    if (!found) self.f.diagnostics.push(error);
  }
}

/** Call after the last statement. */
export function endParseOfFile<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  switch (self.firstParse.stage) {
    case FirstParseStage.Off:
      return;
    case FirstParseStage.Recorded: {
      takeScannerErrors(self);
      const all = self.f.diagnostics.all();
      const records = pinned(new Records<Diagnostic>());
      for (const item of all) {
        if (item.kind !== DiagnosticKind.Parse) continue;
        records.push(item.clone());
      }
      self.firstParse.errors.become(records);
      const diagnostics = self.firstParse.errors.all();
      const vec = pinned(new Vec<u32>());
      let state: u32 = 0;
      for (const diagnostic of diagnostics) {
        state = Math.max(diagnostic.start, state);
        vec.push(state);
      }
      self.firstParse.largestStarts.become(vec);
      return;
    }
    default: {
      takeScannerErrors(self);
      reparseSpansBehindEnd(self);
      const first = self.firstParse;
      const rest = first.copied;
      const copied: Lasting<Diagnostic[]> =
        first.spans.length === 0
          ? first.errors.all()
          : first.errorsFrom(rest < first.statements.length ? first.statements.room[rest][0] : null);
      for (const item of copied) {
        self.f.diagnostics.push(item.clone());
      }
      return;
    }
  }
}

/** `parseIdentifier`, at a token that isn't an identifier. Returns the name and the node's position. */
export function missingName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): [SemaAtom, u32] {
  "use cold";
  const full = self.lx.fullStart;
  const other = missingIdentifier(self, 0, 0);
  const name = other[0];
  if (name === empty) return [name, full];
  return other;
}

/** `parseIdentifierWithDiagnostic(code)` as an expression, at a token that isn't an identifier. */
export function missingExpression<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, code: u32): ExprId {
  "use cold";
  if (self.lx.token === TokenT.CloseParen && self.options.dialect.oxc && recovers(self)) emptyParenthesesLikeOxc(self);
  missingIdentifier(self, code, 0);
  if (recovers(self)) return self.addExpr({ kind: ExprKindTag.Missing }, self.lx.start, self.lx.fullStart);
  return EXPR_ID_NONE;
}

/** `TokenValue()`. `previous`: the previous token's value, which a punctuator leaves unchanged. */
function tokenValue<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, previous: Bytes): Buf {
  const token = self.lx.token;
  switch (token) {
    case TokenT.Number:
      return numberToString(self.lx.number);
    case TokenT.BigInt:
      return bigintTokenValue(self.lx.text());
    case TokenT.String:
    case TokenT.NoSubstitutionTemplate:
    case TokenT.TemplateHead:
      return Buf.of(self.lx.textOf(self.lx.atom));
  }
  if (tIsIdentifierOrKeyword(token)) return Buf.of(self.lx.textOf(self.lx.atom));
  return Buf.of(previous);
}

/** `parseErrorForMissingSemicolonAfter` */
export function missingSemicolonAfter<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  expression: ExprId,
): void {
  "use cold";
  if (expression >= self.f.exprs.length) {
    expected(self, TokenT.Semicolon);
    return;
  }
  const kind = self.f.exprs.room[expression].kind;
  const pos = self.f.exprs.room[expression].pos;
  const end = self.f.exprs.room[expression].end;
  const isParenthesized = self.isParenthesized(expression);
  if (kind.kind === ExprKindTag.TaggedTemplate) {
    const call = kind.value;
    if (!isParenthesized) {
      const template = fileInTemplateOf_Growable(self.f, call);
      const from = template < self.f.exprs.length ? self.f.exprs.room[template].pos : pos;
      error(self, 1443, [from, end], []);
      return;
    }
  }
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    if (!isParenthesized) {
      missingSemicolonAfterIdentifier(self, name, [pos, end]);
      return;
    }
  }
  expected(self, TokenT.Semicolon);
}

/** `parseErrorForMissingSemicolonAfter`, for the identifier `name` at `pos..end`. */
function missingSemicolonAfterIdentifier<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  name: SemaAtom,
  given: [u32, u32],
): void {
  const [pos, end] = given;
  const word = pinned(Buf.of(self.lx.textOf(name)));
  const here = rangeOfToken(self);
  const token = self.lx.token;
  // oxc treats the word like any other name.
  if (self.options.dialect.oxc && word.length !== 0 && token !== TokenT.Invalid) {
    // `parseErrorForInvalidName`
    error(self, 1434, [pos, end], []);
    return;
  }
  let suggestion: Pinned<Buf> | null = null;
  if (word.length === 0) {
    expected(self, TokenT.Semicolon);
    return;
  }
  let at: [u32, u32];
  let code: u32;
  if (isText(word.bytes(), "const") || isText(word.bytes(), "let") || isText(word.bytes(), "var")) {
    at = [pos, end];
    code = 1440;
  } else {
    if (isText(word.bytes(), "declare")) {
      missingSemicolonAfterDeclare(self);
      return;
    }
    if (isText(word.bytes(), "interface")) {
      const codeIfBlank = 1438 as u32;
      const code2 = 2427 as u32;
      const pair: [[u32, u32], u32] = token === TokenT.OpenBrace ? [here, codeIfBlank] : [here, code2];
      at = pair[0];
      code = pair[1];
    } else if (isText(word.bytes(), "is")) {
      at = [pos, self.lx.start];
      code = 1228;
    } else if (isText(word.bytes(), "module") || isText(word.bytes(), "namespace")) {
      const codeIfBlank = 1437 as u32;
      const code2 = 2819 as u32;
      const pair: [[u32, u32], u32] = token === TokenT.OpenBrace ? [here, codeIfBlank] : [here, code2];
      at = pair[0];
      code = pair[1];
    } else if (isText(word.bytes(), "type")) {
      const codeIfBlank = 1439 as u32;
      const code2 = 2457 as u32;
      const pair: [[u32, u32], u32] = token === TokenT.Equals ? [here, codeIfBlank] : [here, code2];
      at = pair[0];
      code = pair[1];
    } else {
      suggestion = keywordSuggestion(word.bytes());
      if (suggestion !== null) {
        at = [pos, end];
        code = 1435;
      } else {
        if (suggestion === null && token === TokenT.Invalid) return;
        at = [pos, end];
        code = 1434;
      }
    }
  }
  if (suggestion !== null) {
    error(self, code, at, [suggestion.bytes()]);
    // "Unknown tokens are handled with their own errors in the scanner"
    return;
  }
  if (suggestion === null && (code === 2427 || code === 2457 || code === 2819)) {
    const value = pinned(tokenValue(self, word.bytes()));
    error(self, code, at, [value.bytes()]);
    return;
  }
  error(self, code, at, []);
}

/**
 * `parseErrorForMissingSemicolonAfter`: "If a declared node failed to parse, it would have emitted a diagnostic
 * already." What follows the name may be no declaration at all, and then `bun run` reports it. It takes a decorated
 * class for a declaration.
 */
export function missingSemicolonAfterDeclare<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use inline";
  if (self.options.compiles && !self.isEcmascript && self.lx.token !== TokenT.At) {
    flagEarlyError(self, 1005, [self.lx.start, 0], [tText(TokenT.Semicolon)]);
  }
}

/** `parseSemicolonAfterPropertyName`. `name`: the name and its range, if it's an identifier. */
export function missingSemicolonAfterProperty<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  name: [SemaAtom, [u32, u32]] | null,
  hasType: boolean,
  hasInitializer: boolean,
): void {
  "use cold";
  if (!recovers(self)) {
    fail(self);
    return;
  }
  if (self.lx.token === TokenT.At && !self.lx.newlineBefore) {
    errorAtToken(self, 1436, []);
    return;
  }
  if (self.lx.token === TokenT.OpenParen) {
    if (self.options.dialect.oxc) expected(self, TokenT.Semicolon);
    else errorAtToken(self, 1441, []);
    next(self);
    return;
  }
  if (hasInitializer) {
    expected(self, TokenT.Semicolon);
    return;
  }
  if (!hasInitializer && hasType) {
    errorAtToken(self, 1442, []);
    return;
  }
  if (!hasInitializer && !hasType && name !== null) {
    const name2 = name[0];
    missingSemicolonAfterIdentifier(self, name2, name[1]);
    return;
  }
  expected(self, TokenT.Semicolon);
}

/** `parseHeritageClauses`' loop condition. It only calls `parseList` once it has seen a first clause. */
export function isAtHeritageClause<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isFirst: boolean,
): boolean {
  if (isFirst || !recovers(self)) {
    const token = self.lx.token;
    if (token === TokenT.Extends || token === TokenT.Implements) return true;
    return false;
  }
  return skipToElement(self, ListKind.HeritageClauses);
}

/**
 * Loop condition of `parseList` and `parseDelimitedList`, checked before each element. Reports and skips invalid
 * tokens, then returns true if the `kind` list continues. Only recovery needs this. Without it, a token that can't
 * start an element fails where the element is parsed.
 */
export function isAtElement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, kind: ListKind): boolean {
  "use inline";
  return !recovers(self) || skipToElement(self, kind);
}

function skipToElement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, kind: ListKind): boolean {
  "use cold";
  if (kind === ListKind.SourceElements) {
    if (self.firstParse.stage === FirstParseStage.Reparsed) return moveBesideFirstParse(self);
    // `reparseTopLevelAwait`'s loop calls `parseStatement` at any token, and skips a token
    // if that consumed nothing.
    if (self.reparsesRestOfFile) {
      if (self.lx.start === self.reparsedAt) next(self);
      self.reparsedAt = self.lx.start;
      return self.lx.token !== TokenT.Eof;
    }
    self.hasAwaitInStatement = false;
    self.recoveryHitAwait = false;
  }
  for (;;) {
    switch (listStep(self, kind)) {
      case ListStep.Element:
        return true;
      case ListStep.Skipped:
        break;
      default:
        return false;
    }
  }
}

/** `recoverMissingComma`, which is only needed with recovery. */
export function continuesWithoutComma<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: ListKind,
  element: u32,
): boolean {
  "use inline";
  return recovers(self) && recoverMissingComma(self, kind, element);
}

/**
 * Marks a `kind` list as open. Returns the previous `lists`, which the caller passes to
 * `leaveList` after the list.
 */
export function enterList<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, kind: ListKind): u32 {
  "use inline";
  if (!self.general) return 0;
  const saved = self.lists;
  self.lists = (saved | (1 << kind)) >>> 0;
  return saved;
}

/** Call after the list with the value `enterList` returned. */
export function leaveList<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, lists: u32): void {
  "use inline";
  if (self.general) self.lists = lists;
}

/** Classifies the current token for the `kind` list, before an element. */
function listStep<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, kind: ListKind): ListStep {
  "use inline";
  if (isListElement(self, kind, false)) return ListStep.Element;
  if (isListTerminator(self, kind) || abortListOrSkip(self, kind)) return ListStep.Over;
  return ListStep.Skipped;
}

/**
 * The tail of `parseDelimitedList`'s loop, after an element whose full start is `element` and
 * that isn't followed by a comma. Returns true if the list continues.
 */
function recoverMissingComma<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: ListKind,
  element: u32,
): boolean {
  "use cold";
  if (isListTerminator(self, kind)) return false;
  let closer: Bytes;
  switch (kind) {
    case ListKind.ArgumentExpressions:
    case ListKind.Parameters:
      closer = letters(")");
      break;
    case ListKind.ArrayBindingElements:
    case ListKind.ArrayLiteralMembers:
    case ListKind.TupleElementTypes:
      closer = letters("]");
      break;
    case ListKind.TypeParameters:
    case ListKind.TypeArguments:
      closer = letters(">");
      break;
    default:
      closer = letters("}");
  }
  matched: {
    switch (kind) {
      case ListKind.VariableDeclarations:
        if (self.options.dialect.oxc) {
          // oxc ends these lists at a missing comma.
          expected(self, TokenT.Semicolon);
          return false;
        }
        break;
      case ListKind.HeritageClauseElement:
        if (self.options.dialect.oxc) {
          expected(self, TokenT.OpenBrace);
          return false;
        }
        break;
      case ListKind.EnumMembers:
        if (!self.options.dialect.oxc) {
          errorAtToken(self, 1357, []);
          break matched;
        }
        break;
    }
    expectedInList(self, TokenT.Comma, closer);
  }
  // `{ a; b }`
  if (
    (kind === ListKind.ObjectLiteralMembers || kind === ListKind.ImportAttributes) &&
    self.lx.token === TokenT.Semicolon &&
    !self.lx.newlineBefore
  )
    next(self);
  // "Consume a token to advance the parser in some way and avoid an infinite loop"
  if (self.lx.fullStart === element) next(self);
  return true;
}

/**
 * `abortParsingListOrMoveToNextToken`, at a token that neither starts an element of `kind` nor
 * ends the list. Returns true if the list ends because an enclosing list can use the token.
 */
function abortListOrSkip<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, kind: ListKind): boolean {
  parsingContextError(self, kind);
  if (isInSomeParsingContext(self, kind)) return true;
  next(self);
  self.f.afterSkipped.push(self.lx.start);
  return false;
}

/** `isInSomeParsingContext`, at a token that doesn't start an element of the `kind` list. */
function isInSomeParsingContext<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: ListKind,
): boolean {
  let open: u32 = self.lists;
  // `reparseTopLevelAwait` reparses a top-level statement that has an `await` as a name, and
  // no statement list is open during that reparse. The first parse used this one as a name
  // if a name starts an element.
  if (self.lx.token === TokenT.Await && self.firstParse.isOff() && hasContext(self, TOP_LEVEL) && hasContext(self, AWAIT)) {
    const saved = enterContext(self, 0, AWAIT);
    const wasElement = isListElement(self, kind, false);
    self.context = saved;
    if (wasElement || self.options.dialect.oxc) {
      self.noteAwait();
      self.hasAwaitIdentifier = true;
      self.recoveryHitAwait = true;
    }
  }
  const isClosed = (self.options.dialect.oxc as boolean) ? self.hasAwaitInStatement : self.isInReparse;
  if (isClosed) {
    open = (open & 0xfffffffe) >>> 0;
    // Makes `fileOf` try parsing the file as a script.
    self.hasTopLevelAwait ||= self.isReparsePossible;
  }
  const isInSome = anyFrom(1, 23, i => {
    const kind = ALL_LISTS_AT_HAND[i];
    return (open & (1 << kind)) !== 0 && (isListElement(self, kind, true) || isListTerminator(self, kind));
  });
  if (
    !isInSome &&
    (open & (1 << ListKind.SourceElements)) !== 0 &&
    (isListElement(self, ListKind.SourceElements, true) || isListTerminator(self, ListKind.SourceElements))
  ) {
    self.usedListOfFile = true;
    return true;
  }
  // The first parse ended its statement at this token.
  if (!isInSome && open !== self.lists && !self.recoveryHitAwait && isListElement(self, ListKind.SourceElements, true))
    self.reparsesRestOfFile = true;
  return isInSome;
}

/** `IsKeyword` */
function isAtKeyword<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  return tCmp(self.lx.token, TokenT.PrivateIdentifier) > 0;
}

/** `parsingContextErrors` */
function parsingContextError<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, kind: ListKind): void {
  const word = self.lx.text();
  let code: u32;
  matched: {
    switch (kind) {
      case ListKind.SourceElements:
        if (self.lx.token === TokenT.Import && self.options.dialect.oxc) break;
        if (self.lx.token === TokenT.Default) {
          errorAtToken(self, 1005, [letters("export")]);
          return;
        }
        code = 1128;
        break matched;
      case ListKind.BlockStatements:
        if (self.lx.token === TokenT.Import && self.options.dialect.oxc) break;
        code = 1128;
        break matched;
      case ListKind.SwitchClauses:
        code = 1130;
        break matched;
      case ListKind.SwitchClauseStatements:
        code = 1129;
        break matched;
      case ListKind.TypeMembers:
        code = 1131;
        break matched;
      case ListKind.ClassMembers:
        if (self.options.dialect.oxc) {
          code = 1109;
          break matched;
        }
        code = 1068;
        break matched;
      case ListKind.EnumMembers:
        code = 1132;
        break matched;
      case ListKind.HeritageClauseElement:
        code = 1109;
        break matched;
      case ListKind.VariableDeclarations:
        if (isAtKeyword(self)) {
          // `TokenToString`
          const word = pinned(Buf.of(self.lx.textOf(self.lx.atom)));
          errorAtToken(self, 1389, [word.bytes()]);
          return;
        }
        if (self.options.dialect.oxc) {
          // "Expression expected.", reported with oxc's message.
          code = 1109;
          break matched;
        }
        code = 1134;
        break matched;
      case ListKind.ObjectBindingElements:
        code = 1180;
        break matched;
      case ListKind.ArrayBindingElements:
        code = 1181;
        break matched;
      case ListKind.ArgumentExpressions:
        if (self.options.dialect.oxc) {
          code = 1109;
          break matched;
        }
        code = 1135;
        break matched;
      case ListKind.ObjectLiteralMembers:
        code = 1136;
        break matched;
      case ListKind.ArrayLiteralMembers:
        code = 1137;
        break matched;
      case ListKind.Parameters:
        if (isAtKeyword(self)) {
          errorAtToken(self, 1390, [word]);
          return;
        }
        code = 1138;
        break matched;
      case ListKind.TypeParameters:
        code = 1139;
        break matched;
      case ListKind.TypeArguments:
        code = 1140;
        break matched;
      case ListKind.TupleElementTypes:
        code = 1110;
        break matched;
      case ListKind.HeritageClauses:
        code = 1179;
        break matched;
      case ListKind.ImportOrExportSpecifiers:
        if (self.lx.token === TokenT.From) {
          errorAtToken(self, 1005, [letters("}")]);
          return;
        }
        code = 1003;
        break matched;
      case ListKind.ImportAttributes:
        code = 1478;
        break matched;
      default:
        code = 1003;
        break matched;
    }
    // `import;`, which oxc parses as a declaration.
    const start = self.lx.start;
    lookAhead2(self, p => {
      next(p);
      importWithoutCallLikeOxc(p, start);
    });
    return;
  }
  errorAtToken(self, code, []);
}

/** `isBindingIdentifierOrPrivateIdentifierOrPattern` */
function isBindingIdentifierOrPattern<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  const token = self.lx.token;
  return token === TokenT.OpenBrace || token === TokenT.OpenBracket || token === TokenT.PrivateIdentifier || isBindingIdentifier(self);
}

/** `isStartOfStatement` */
export function isStartOfStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  switch (self.lx.token) {
    case TokenT.At:
    case TokenT.Semicolon:
    case TokenT.OpenBrace:
    case TokenT.Var:
    case TokenT.Let:
    case TokenT.Using:
    case TokenT.Function:
    case TokenT.Class:
    case TokenT.Enum:
    case TokenT.If:
    case TokenT.Do:
    case TokenT.While:
    case TokenT.For:
    case TokenT.Continue:
    case TokenT.Break:
    case TokenT.Return:
    case TokenT.With:
    case TokenT.Switch:
    case TokenT.Throw:
    case TokenT.Try:
    case TokenT.Debugger:
    case TokenT.Catch:
    case TokenT.Finally:
      return true;
    case TokenT.Import: {
      if (isStartOfDeclaration(self)) return true;
      const peek2 = peek(self);
      return peek2 === TokenT.OpenParen || peek2 === TokenT.LessThan || peek2 === TokenT.Dot;
    }
    case TokenT.Const:
    case TokenT.Export:
      return isStartOfDeclaration(self);
    case TokenT.Async:
    case TokenT.Declare:
    case TokenT.Interface:
    case TokenT.Module:
    case TokenT.Namespace:
    case TokenT.Type:
    case TokenT.Global:
    case TokenT.Defer:
      return true;
    case TokenT.Accessor:
    case TokenT.Public:
    case TokenT.Private:
    case TokenT.Protected:
    case TokenT.Static:
    case TokenT.Readonly:
      return (
        self.options.dialect.oxc ||
        isStartOfDeclaration(self) ||
        !lookAhead(self, p => {
          next(p);
          return tIsIdentifierOrKeyword(p.lx.token) && !p.lx.newlineBefore;
        })
      );
    default:
      return self.isStartOfExpression();
  }
}

/** `scanClassMemberStart`, in a `lookAhead`. */
function isClassMemberStart<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  if (self.lx.token === TokenT.At) return true;
  return lookAhead<GENERAL, COMMENTS, boolean>(self, p => {
    let name: TokenT | null = null;
    while (tIsModifier(p.lx.token)) {
      name = p.lx.token;
      // `IsClassMemberModifier`
      switch (p.lx.token) {
        case TokenT.Public:
        case TokenT.Private:
        case TokenT.Protected:
        case TokenT.Readonly:
        case TokenT.Override:
        case TokenT.Static:
        case TokenT.Accessor:
          return true;
      }
      next(p);
    }
    if (p.lx.token === TokenT.Asterisk) return true;
    if (isLiteralPropertyName(p)) {
      name = p.lx.token as TokenT | null;
      next(p);
    }
    if (p.lx.token === TokenT.OpenBracket) return true;
    if (name === null) return false;
    let holds: boolean = tCmp(name, TokenT.PrivateIdentifier) <= 0 || name === TokenT.Get || name === TokenT.Set;
    if (!holds) {
      switch (p.lx.token) {
        case TokenT.OpenParen:
        case TokenT.LessThan:
        case TokenT.Exclamation:
        case TokenT.Colon:
        case TokenT.Equals:
        case TokenT.Question:
          holds = true;
          break;
        default:
          holds = false;
      }
    }
    return holds || canParseSemicolon(p);
  });
}

/** `scanTypeMemberStart`, in a `lookAhead`. */
function isTypeMemberStart<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  const token = self.lx.token;
  if (token === TokenT.OpenParen || token === TokenT.LessThan || token === TokenT.Get || token === TokenT.Set) return true;
  return lookAhead<GENERAL, COMMENTS, boolean>(self, p => {
    let hasName: boolean = false;
    while (tIsModifier(p.lx.token)) {
      hasName = true;
      next(p);
    }
    if (p.lx.token === TokenT.OpenBracket) return true;
    if (isLiteralPropertyName(p)) {
      hasName = true;
      next(p);
    }
    if (!hasName) return false;
    const token = p.lx.token as TokenT;
    let holds: boolean;
    switch (token) {
      case TokenT.OpenParen:
      case TokenT.LessThan:
      case TokenT.Question:
      case TokenT.Colon:
      case TokenT.Comma:
        holds = true;
        break;
      default:
        holds = false;
    }
    return holds || canParseSemicolon(p);
  });
}

/** `isListElement` */
function isListElement<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: ListKind,
  isRecovering: boolean,
): boolean {
  const token = self.lx.token;
  switch (kind) {
    case ListKind.SourceElements:
    case ListKind.BlockStatements:
    case ListKind.SwitchClauseStatements:
      return !(token === TokenT.Semicolon && isRecovering) && isStartOfStatement(self);
    case ListKind.SwitchClauses:
      if (token === TokenT.Case || token === TokenT.Default) return true;
      return false;
    case ListKind.TypeMembers:
      return isTypeMemberStart(self);
    case ListKind.ClassMembers:
      return isClassMemberStart(self) || (token === TokenT.Semicolon && !isRecovering);
    case ListKind.EnumMembers:
      return token === TokenT.OpenBracket || isLiteralPropertyName(self);
    case ListKind.ObjectLiteralMembers:
      return (
        token === TokenT.OpenBracket ||
        token === TokenT.Asterisk ||
        token === TokenT.DotDotDot ||
        token === TokenT.Dot ||
        isLiteralPropertyName(self)
      );
    case ListKind.ObjectBindingElements:
      return token === TokenT.OpenBracket || token === TokenT.DotDotDot || isLiteralPropertyName(self);
    case ListKind.ImportAttributes:
      return tIsIdentifierOrKeyword(token) || token === TokenT.String;
    case ListKind.JsxAttributes:
      return tIsIdentifierOrKeyword(token) || token === TokenT.OpenBrace;
    case ListKind.JsxChildren:
      return true;
    case ListKind.HeritageClauseElement:
      if (isRecovering && token !== TokenT.OpenBrace) return isIdentifier(self) && isHeritageElement(self);
      return isHeritageElement(self);
    case ListKind.VariableDeclarations:
      return isBindingIdentifierOrPattern(self);
    case ListKind.ArrayBindingElements:
      return token === TokenT.Comma || token === TokenT.DotDotDot || isBindingIdentifierOrPattern(self);
    case ListKind.TypeParameters:
      return token === TokenT.In || token === TokenT.Const || isIdentifier(self);
    case ListKind.ArrayLiteralMembers:
      return token === TokenT.Comma || token === TokenT.Dot || token === TokenT.DotDotDot || self.isStartOfExpression();
    case ListKind.ArgumentExpressions:
      return token === TokenT.DotDotDot || self.isStartOfExpression();
    case ListKind.Parameters:
      return isStartOfParameter(self);
    case ListKind.TypeArguments:
    case ListKind.TupleElementTypes:
      return token === TokenT.Comma || isStartOfType(self) || isNameInTypeForOxc(self);
    case ListKind.HeritageClauses:
      if (token === TokenT.Extends || token === TokenT.Implements) return true;
      return false;
    default:
      if (token === TokenT.From && peek(self) === TokenT.String) return false;
      return token === TokenT.String || tIsIdentifierOrKeyword(token);
  }
}

/** `isListTerminator` */
function isListTerminator<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, kind: ListKind): boolean {
  const token = self.lx.token;
  if (token === TokenT.Eof) return true;
  switch (kind) {
    case ListKind.SourceElements:
      return false;
    case ListKind.BlockStatements:
    case ListKind.SwitchClauses:
    case ListKind.TypeMembers:
    case ListKind.ClassMembers:
    case ListKind.EnumMembers:
    case ListKind.ObjectLiteralMembers:
    case ListKind.ObjectBindingElements:
    case ListKind.ImportOrExportSpecifiers:
    case ListKind.ImportAttributes:
      return (token as TokenT) === TokenT.CloseBrace;
    case ListKind.SwitchClauseStatements: {
      const t = token as TokenT;
      if (t === TokenT.CloseBrace || t === TokenT.Case || t === TokenT.Default) return true;
      return false;
    }
    case ListKind.HeritageClauseElement: {
      const t = token as TokenT;
      if (t === TokenT.OpenBrace || t === TokenT.Extends || t === TokenT.Implements) return true;
      return false;
    }
    case ListKind.VariableDeclarations: {
      // "For better error recovery, if we see an '=>' then we just stop immediately." oxc doesn't.
      const holds = canParseSemicolon(self) || holdsFor(token as TokenT, t => t === TokenT.In || t === TokenT.Of);
      return holds || ((token as TokenT) === TokenT.EqualsGreaterThan && !self.options.dialect.oxc);
    }
    case ListKind.TypeParameters:
      switch (token as TokenT) {
        case TokenT.GreaterThan:
        case TokenT.OpenParen:
        case TokenT.OpenBrace:
        case TokenT.Extends:
        case TokenT.Implements:
          return true;
        default:
          return false;
      }
      break;
    case ListKind.ArgumentExpressions: {
      const t = token as TokenT;
      if (t === TokenT.CloseParen || t === TokenT.Semicolon) return true;
      return false;
    }
    case ListKind.ArrayLiteralMembers:
    case ListKind.TupleElementTypes:
    case ListKind.ArrayBindingElements:
      return (token as TokenT) === TokenT.CloseBracket;
    case ListKind.Parameters: {
      const t = token as TokenT;
      if (t === TokenT.CloseParen || t === TokenT.CloseBracket) return true;
      return false;
    }
    case ListKind.TypeArguments:
      return (token as TokenT) !== TokenT.Comma;
    case ListKind.HeritageClauses: {
      const t = token as TokenT;
      if (t === TokenT.OpenBrace || t === TokenT.CloseBrace) return true;
      return false;
    }
    case ListKind.JsxAttributes: {
      const t = token as TokenT;
      if (t === TokenT.GreaterThan || t === TokenT.Slash) return true;
      return false;
    }
    default:
      return (token as TokenT) === TokenT.LessThan && peek(self) === TokenT.Slash;
  }
}
