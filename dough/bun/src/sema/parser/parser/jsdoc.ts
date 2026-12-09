"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiLetter, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { allFrom, either } from "../../../../rust/lists.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { contains, containsChar, immutableIndexOfChar, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { containsJsLineBreak } from "../../../bun-core/string/immutable/whitespace.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfU32 } from "../../../common/manuals.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { isSafeToRecurse } from "../../../model/core/util.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  ATOM_NONE,
  KNOWN_Array,
  KNOWN_Object,
  KNOWN_const,
  ReadonlyArray,
  type SemaAtom,
  atomIsNone,
  atomIsSome,
  empty,
} from "../../atom.ts";
import { scopeIdFrom } from "../../bind/index.ts";
import {
  Import as JsdocImport,
  JSDocScannerState,
  JSDocToken,
  type JsDoc,
  Syntax,
  type SyntaxTag,
  TYPE_SHAPE_ARRAY,
  TYPE_SHAPE_ARRAY_REFERENCE,
  TYPE_SHAPE_CONST,
  TYPE_SHAPE_OBJECT_OR_OBJECT_ARRAY,
  TYPE_SHAPE_OPTIONAL,
  TYPE_SHAPE_VARIADIC,
  TagKindTag,
  TypeExpr,
  type TypeShape,
  read,
} from "../../check/jsdoc.ts";
import { unescapedIdentifier } from "../../check/spans.ts";
import {
  type ClassId,
  type Comment,
  DIAGNOSTIC_NO_LENGTH,
  Diagnostic,
  DiagnosticKind,
  EMPTY_ID_LIST,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  type ExprId,
  FLAGS_STATIC,
  FN_ID_NONE,
  type Flags,
  type FnId,
  type IdList,
  Import as SemaHirImport,
  ImportSpec,
  JSDocTypeKind,
  JsDocHost,
  type JsDocTypeOwner,
  JsDocTypeOwnerKind,
  Keyword,
  Member,
  type MemberId,
  MemberKind,
  type Modifier,
  ModifierKindTag,
  NAME_QUALIFIED,
  Name,
  type NameId,
  type ParamId,
  type Prop,
  type PropId,
  PropKeyKind,
  STMT_ID_NONE,
  Span,
  SpecifierKind,
  SpecifierUse,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TextRange,
  type TypeNodeId,
  type TypeNodeKind,
  TypeNodeKindTag,
  type VarDeclId,
  fileInAddImport,
  fileInAddModifiers,
  fileInStmt,
  jsDocTypeOwnerCmp,
  typeNodeIdIsSome,
} from "../../hir.ts";
import type { FileInGrowable } from "../../node.ts";
import { type Options, Rejection } from "../index.ts";
import type { Mark } from "../lexer.ts";
import { finishListElements, importSpecAsNode } from "./comments.ts";
import type { Parser } from "./expr.ts";
import {
  AMBIENT,
  AWAIT,
  type Checkpoint,
  TOP_LEVEL,
  TYPE,
  YIELD,
  atom,
  eat,
  expect,
  hasContext,
  hasFailed,
  isIdentifier,
  isInList,
  isTooDeep,
  next,
  nextAfterName,
  parserCheckpoint,
  readsJsdoc,
  reject,
  rollback,
} from "./index.ts";
import {
  type ExportName,
  identifierOfDeclaration,
  importAttributesOfDeclaration,
  importOrExportSpecifier,
  stringLiteralExpected,
  unusualNameOfImportSpecifier,
} from "./module.ts";
import { ListKind, continuesWithoutComma, enterList, error as recoverError, isAtElement, leaveList, takeScannerErrors } from "./recover.ts";
import { type Host, HostKind, reparseTags } from "./reparse.ts";
import { attributesSince, classInComment, enterTypescriptDialect, leaveTypescriptDialect } from "./runtime-syntax.ts";
import { ModifiersOf, type Start, modifiers as stmtModifiers } from "./stmt.ts";
import { addType, typeArguments, typeOrTypePredicate } from "./ty.ts";
import { TokenT, tIsIdentifierOrKeyword } from "../token.ts";
import { sharedSortByKey, sharedSortUnstable6, sharedSortUnstableByKey } from "../../util.ts";

class ParserAsSyntax<U extends boolean, V extends boolean> extends Syntax {
  constructor(readonly it: Parser<U, V>) {
    super();
  }

  nextToken(a: usize): JSDocScannerState {
    return parserNextToken<U, V>(this.it, a);
  }

  parseJsdocType(a: JSDocScannerState): [TypeExpr, JSDocScannerState] {
    return parserParseJsdocType<U, V>(this.it, a);
  }

  parseTypeArguments(a: JSDocScannerState): [JSDocScannerState | null, JSDocScannerState] {
    return parserParseTypeArguments<U, V>(this.it, a);
  }

  parseExpression(a: JSDocScannerState): JSDocScannerState {
    return parserParseExpression<U, V>(this.it, a);
  }

  parseModifiers(a: JSDocScannerState, b: Pinned<Vec<[u32, u32]>>): JSDocScannerState {
    return parserParseModifiers<U, V>(this.it, a, b);
  }

  parseImportTag(a: JSDocScannerState): [JsdocImport, JSDocScannerState] {
    return parserParseImportTag<U, V>(this.it, a);
  }

  parseErrorAt(a: u32, b: usize, c: usize, d: Lasting<Bytes[]>): void {
    parserParseErrorAt(this.it, a, b, c, d);
  }

  mark(): usize {
    return parserMark<U, V>(this.it);
  }

  rewind(a: usize): void {
    parserRewind(this.it, a);
  }
}

/** `isJSDocLikeText` */
const JSDOC_LIKE: u8 = 1 << 0;

/** `TokenFlagsPrecedingJSDocWithSeeOrLink` */
const SEE_OR_LINK: u8 = 1 << 1;

/** A comment without this flag has no `@augments` or `@extends` tag. */
const AUGMENTS: u8 = 1 << 2;

/** A comment without this flag has no `@param`, `@arg` or `@argument` tag. */
const PARAM: u8 = 1 << 3;

/** `GetJSDocCommentRanges`: the JSDoc comments before a token. */
export class Attached implements Value {
  constructor(
    /** The comments that were read, with or without tags, in order. */
    readonly docs: Inline<Pinned<Vec<JsDoc>>>,
    /** True if the last of `docs` has tags and is also the last of all the JSDoc comments. */
    public lastHasTags: boolean,
    /**
     * From the start of the first JSDoc comment to the end of the last, whether they were read or not. `null` if there
     * are none.
     */
    public range: TextRange | null,
    /** `jsdocScannerInfoHasSeeOrLink` */
    public hasSeeOrLink: boolean,
  ) {}

  moved(): Attached {
    return new Attached(this.docs.moved(), this.lastHasTags, this.range, this.hasSeeOrLink);
  }
}

/** How much of a reparsed node the checker visits, which determines which errors about it are reported. */
export const enum Reach {
  /** `checkSourceElement` visits it. */
  Checked,
  /** Only `getTypeFromTypeNode` is called for it. */
  Resolved,
  /** `checkImportDeclaration` returns before it looks at it. */
  Unvisited,
}

/** The parser's state for a file's JSDoc comments (`Parser.jsdoc`). */
export class State implements Value {
  constructor(
    /** `flags`: a comment that has one of these is read. If 0, no comment is read and `Parser.readsJsdoc` is false. */
    readonly wanted: u8,
    /** True while the lexer is inside a comment, where nodes don't have comments. */
    public isInComment: boolean,
    /** `reparseList` for all open statement lists. Each list owns the entries past the length it saw when it began. */
    readonly reparsed: Inline<Pinned<Vec<StmtId>>>,
    /** The starts of the comments whose errors were added to the file, in the order they were read. */
    readonly attached: Inline<Pinned<Vec<u32>>>,
    /** The type of a `@type` tag, keyed by the property's index in `Stacks.props`. */
    readonly propertyTypes: Inline<Pinned<Vec<[u32, TypeNodeId]>>>,
    /** The functions that have a `FullSignature`. */
    readonly fullSignatures: Inline<Pinned<HashSet<u32, typeof OfU32>>>,
    /** The functions whose `@param` tags were compared with their parameters. */
    readonly documentedFunctions: Inline<Pinned<HashSet<u32, typeof OfU32>>>,
  ) {}

  moved(): State {
    return new State(
      this.wanted,
      this.isInComment,
      this.reparsed.moved(),
      this.attached.moved(),
      this.propertyTypes.moved(),
      this.fullSignatures.moved(),
      this.documentedFunctions.moved(),
    );
  }

  /** `typescriptFlags` is the result of `readByChecker` for a file that's being parsed a second time. */
  static new(options: Pinned<Options>, hasInterner: boolean, typescriptFlags: u8): State {
    const isScript = options.isJavascript && !options.isJson;
    const isOtherDialect = isScript && ((options.dialect.ecmascript && !options.compiles) || options.dialect.flow);
    const reads = options.readsJsdoc && hasInterner && !options.isJson && !isOtherDialect;
    const wanted = !reads ? 0 : reads && isScript ? JSDOC_LIKE : typescriptFlags;
    return new State(
      wanted,
      /* isInComment */ false,
      /* reparsed */ new Vec<u32>(),
      /* attached */ new Vec<u32>(),
      /* propertyTypes */ new Vec<[u32, u32]>(),
      /* fullSignatures */ HashSet.default2(OfU32),
      /* documentedFunctions */ HashSet.default2(OfU32),
    );
  }
}

/** The lengths of the lists that a speculative parse rolls back and that `FileLens` doesn't cover. */
export class Lens implements Value {
  constructor(
    public reparsed: u32,
    readonly attached: u32,
    readonly propertyTypes: u32,
    readonly fullSignatures: u32,
    readonly documentedFunctions: u32,
    readonly hosts: u32,
    readonly types: u32,
    readonly modifiers: u32,
    readonly memberComments: u32,
    readonly paramErrors: u32,
    readonly functionsWithParamTags: u32,
    readonly unmatchedAugmentsTags: u32,
  ) {}

  static default(): Pinned<Lens> {
    "use inline";
    return new Lens(
      /* reparsed */ 0,
      /* attached */ 0,
      /* propertyTypes */ 0,
      /* fullSignatures */ 0,
      /* documentedFunctions */ 0,
      /* hosts */ 0,
      /* types */ 0,
      /* modifiers */ 0,
      /* memberComments */ 0,
      /* paramErrors */ 0,
      /* functionsWithParamTags */ 0,
      /* unmatchedAugmentsTags */ 0,
    );
  }

  static of(state: Pinned<State>, file: FileInGrowable): Pinned<Lens> {
    "use cold";
    return new Lens(
      state.reparsed.length,
      state.attached.length,
      state.propertyTypes.length,
      state.fullSignatures.all.length >>> 0,
      state.documentedFunctions.all.length >>> 0,
      file.jsdocHosts.length,
      file.jsdocTypes.length,
      file.jsdocModifiers.length,
      file.jsdocMemberComments.length,
      file.jsdocParamErrors.length,
      file.functionsWithParamTags.length,
      file.unmatchedAugmentsTags.length,
    );
  }

  /** `fns` is how many functions the file had at the checkpoint. */
  restore(this: Pinned<Lens>, state: Pinned<State>, file: FileInGrowable, fns: u32): void {
    "use cold";
    state.reparsed.truncate(this.reparsed);
    state.attached.truncate(this.attached);
    state.propertyTypes.truncate(this.propertyTypes);
    // Anything inserted since the checkpoint is a function that was added since then.
    if (state.fullSignatures.all.length > this.fullSignatures) state.fullSignatures.retain(given => given < fns);
    if (state.documentedFunctions.all.length > this.documentedFunctions) state.documentedFunctions.retain(given => given < fns);
    file.jsdocHosts.truncate(this.hosts);
    file.jsdocTypes.truncate(this.types);
    file.jsdocModifiers.truncate(this.modifiers);
    file.jsdocMemberComments.truncate(this.memberComments);
    file.jsdocParamErrors.truncate(this.paramErrors);
    file.functionsWithParamTags.truncate(this.functionsWithParamTags);
    file.unmatchedAugmentsTags.truncate(this.unmatchedAugmentsTags);
  }
}

/** Returns `TokenFullStart` of the token at `token` if comments precede it, otherwise `token`. */
function fullStartBefore(comments: Lasting<Comment[]>, token: u32): u32 {
  const before = partitionPoint(comments, 0, comments.length, comment => comment.pos < token);
  if (before >= 1) {
    const at = before - 1;
    const comment = at < comments.length ? comments[at] : null;
    if (comment !== null) {
      if (comment.nextTokenStart === token) return comment.prevTokenEnd;
    }
  }
  return token;
}

/** `finishJsdoc`, for the file with the text `src` and the comments `comments`. */
function finishJsdocLists(file: FileInGrowable, src: Bytes, comments: Lasting<Comment[]>): void {
  for (const comment of comments) {
    const { pos: start, end } = comment;
    const comment2 = start <= end && end <= src.length ? cut(src, start, end) : NOTHING;
    if (isJsdocLike(comment2) && canHaveTags(comment2)) file.jsdocComments.push([start, end]);
  }
  // A type is scanned at least twice.
  sharedSortUnstable6<u32>(file.jsdocAsterisks.all());
  file.jsdocAsterisks.dedup((x, y) => x === y);
  // Only `findOriginatingJSDocSatisfiesTag` reads them.
  if (file.jsdocHosts.all().some(x => x.firstSatisfiesTag !== 0xffffffff)) {
    sharedSortByKey(file.jsdocHosts.all(), host => host.token, u32Cmp);
    file.jsdocHosts.dedup((x, y) => x.token === y.token);
  } else {
    file.jsdocHosts.length = 0;
  }
  sharedSortUnstableByKey<[JsDocTypeOwner, TypeNodeId], JsDocTypeOwner>(file.jsdocTypes.all(), it => it[0], jsDocTypeOwnerCmp);
  sharedSortUnstableByKey<[ExprId, Flags], ExprId>(file.jsdocModifiers.all(), it => it[0], u32Cmp);
  sharedSortUnstableByKey<[MemberId, Bytes], MemberId>(file.jsdocMemberComments.all(), it => it[0], u32Cmp);
  // A type is reparsed for each node it annotates.
  if (file.importAttributes.length > 1) {
    sharedSortByKey(file.importAttributes.all(), it => it[0], u32Cmp);
    file.importAttributes.dedup((x, y) => x[0] === y[0]);
  }
}

/** The state `parseJSDocComment` saves. */
class Outer implements Value {
  constructor(
    readonly mark: Mark,
    readonly src: Bytes,
    readonly comments: Inline<Pinned<Vec<Comment>>>,
    readonly commentDirectives: usize,
    readonly ignoreComments: usize,
    readonly context: u32,
    readonly lists: u32,
    readonly errorsAt: [u32, u32],
    readonly lastNullableType: [TypeNodeId, u32],
    readonly parameterQuestionPos: u32,
    readonly hasTopLevelAwait: boolean,
    readonly dialect: boolean,
    /** `saveDiagnosticsLength` */
    readonly diagnostics: usize,
    /** How many there were of `Stacks.strayDecorators` and of `File.strayDecorators`. */
    readonly strayDecorators: [usize, usize],
  ) {}

  moved(): Outer {
    return new Outer(
      this.mark,
      this.src,
      this.comments.moved(),
      this.commentDirectives,
      this.ignoreComments,
      this.context,
      this.lists,
      this.errorsAt,
      this.lastNullableType,
      this.parameterQuestionPos,
      this.hasTopLevelAwait,
      this.dialect,
      this.diagnostics,
      this.strayDecorators,
    );
  }
}

/** A parse that only keeps its parse errors. */
class FirstParse implements Value {
  constructor(
    readonly checkpoint: Pinned<Checkpoint>,
    readonly diagnostics: usize,
  ) {}
}

/** The result of `parseJSDocType`. */
class JsDocType implements Value {
  constructor(
    /** Without the `...` and the `=`. */
    readonly ty: TypeNodeId,
    readonly hasDots: boolean,
    readonly hasEquals: boolean,
    /** True if no token was consumed. */
    readonly isMissing: boolean,
  ) {}
}

/** `isJSDocLikeText` */
function isJsdocLike(comment: Bytes): boolean {
  "use inline";
  if (comment.length >= 4 && comment[1] === ch("*") && comment[2] === ch("*")) {
    const after = comment[3];
    if (after !== ch("/")) return true;
  }
  return false;
}

/** True if a comment that passes `isJSDocLikeText` can have tags. */
function canHaveTags(comment: Bytes): boolean {
  "use inline";
  return endsWithText(comment, "*/") && containsChar(comment, ch("@"));
}

/**
 * `scanJSDocCommentForTags`, which looks for `@see` and `@link`. This also looks for the tags the checker reads in a
 * TypeScript file.
 */
function scanJsdocCommentForTags(comment: Bytes): u8 {
  let found: u8 = 0;
  for (;;) {
    const at = indexOfCharUsize(comment, ch("@"));
    if (at === null) break;
    const from = at + 1;
    comment = from <= comment.length ? cut(comment, from) : NOTHING;
    let count = 0;
    for (const item of comment) {
      if (!isAsciiLetter(item)) break;
      count++;
    }
    // `ScanJSDocToken` decodes an escape in a name.
    // `hasJSDocTag`
    const bytes = count <= comment.length ? cut(comment, 0, count) : NOTHING;
    found |=
      count < comment.length && comment[count] === ch("\\")
        ? AUGMENTS | PARAM
        : (isText(bytes, "see") || isText(bytes, "link") || isText(bytes, "linkcode") || isText(bytes, "linkplain")) &&
            (count >= comment.length ||
              (count < comment.length &&
                (comment[count] === ch(" ") ||
                  comment[count] === 9 ||
                  comment[count] === 10 ||
                  comment[count] === 13 ||
                  comment[count] === ch("}") ||
                  comment[count] === ch("*"))))
          ? SEE_OR_LINK
          : isText(bytes, "augments") || isText(bytes, "extends")
            ? AUGMENTS
            : isText(bytes, "param") || isText(bytes, "arg") || isText(bytes, "argument")
              ? PARAM
              : 0;
  }
  return found;
}

/** What `readByChecker` answers if every `@` of `text` with the name of a tag behind it is a tag of a JSDoc comment. */
export function guessWhatCheckerReads(text: Bytes, isDeclarationFile: boolean): u8 {
  let hasParam: boolean = false;
  let hasAugments: boolean = false;
  let hasSeeOrLink: boolean = false;
  let rest = text;
  for (;;) {
    const at = immutableIndexOfChar(rest, ch("@"));
    if (at === null) break;
    rest = cut(rest, at + 1);
    hasParam ||= startsWithText(rest, "param") || startsWithText(rest, "arg");
    hasAugments ||= startsWithText(rest, "augments") || startsWithText(rest, "extends");
    hasSeeOrLink ||= startsWithText(rest, "see") || startsWithText(rest, "link");
  }
  if (hasParam && !isDeclarationFile && (contains(text, letters("arguments")) || contains(text, letters("\\u")))) return JSDOC_LIKE;
  if (hasAugments && hasSeeOrLink) return AUGMENTS;
  return 0;
}

export function tagsIn(text: Bytes, comments: Lasting<Comment[]>): u8 {
  let found: u8 = 0;
  for (const comment of comments) {
    const { pos: start, end } = comment;
    const comment2 = start <= end && end <= text.length ? cut(text, start, end) : NOTHING;
    if (isJsdocLike(comment2)) {
      const more = scanJsdocCommentForTags(comment2);
      found |= more;
    }
  }
  return found;
}

/**
 * Returns the `flags` that select which JSDoc comments of a TypeScript file have to be read. Only the checker reads
 * their tags, in two functions. `found` is `tagsIn` all comments of `text`.
 */
export function readByChecker(text: Bytes, found: u8, isDeclarationFile: boolean): u8 {
  // `checkUnmatchedJSDocParameters` reports nothing in TypeScript, but for a function with a `@param` tag
  // `containsArgumentsReference` resolves the identifiers named `arguments` in the body. `getAllJSDocTags` needs to
  // know whether each comment has tags.
  if ((found & PARAM) !== 0 && !isDeclarationFile && (contains(text, letters("arguments")) || contains(text, letters("\\u"))))
    return JSDOC_LIKE;
  // `checkGrammarClassDeclarationHeritageClauses`, which reads `EagerJSDoc`.
  if ((found & AUGMENTS) !== 0 && (found & SEE_OR_LINK) !== 0) return AUGMENTS;
  return 0;
}

/** Maps a `Scan` token to the token kinds the JSDoc parser distinguishes. */
function tokenOf(token: TokenT): JSDocToken {
  switch (token) {
    case TokenT.Eof:
      return JSDocToken.EndOfFile;
    case TokenT.At:
      return JSDocToken.At;
    case TokenT.Asterisk:
      return JSDocToken.Asterisk;
    case TokenT.OpenBrace:
      return JSDocToken.OpenBrace;
    case TokenT.CloseBrace:
      return JSDocToken.CloseBrace;
    case TokenT.OpenBracket:
      return JSDocToken.OpenBracket;
    case TokenT.CloseBracket:
      return JSDocToken.CloseBracket;
    case TokenT.LessThan:
      return JSDocToken.LessThan;
    case TokenT.Equals:
      return JSDocToken.Equals;
    case TokenT.Comma:
      return JSDocToken.Comma;
    case TokenT.Dot:
      return JSDocToken.Dot;
    case TokenT.DotDotDot:
      return JSDocToken.DotDotDot;
    case TokenT.PrivateIdentifier:
      return JSDocToken.PrivateIdentifier;
  }
  if (tIsIdentifierOrKeyword(token)) return JSDocToken.Identifier;
  return JSDocToken.Other;
}

/**
 * True for a `ScanJSDocToken` token that `Scan` wouldn't return at that position. No type or expression starts with
 * it.
 */
function isJsdocOnlyToken(at: JSDocScannerState): boolean {
  let isFromScan = !at.isFromScan;
  if (isFromScan) {
    switch (at.token) {
      case JSDocToken.Unknown:
      case JSDocToken.WhitespaceTrivia:
      case JSDocToken.NewLineTrivia:
      case JSDocToken.Backtick:
      case JSDocToken.Hash:
        isFromScan = true;
        break;
      default:
        isFromScan = false;
    }
  }
  return isFromScan;
}

function parserNextToken<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  from: usize,
): JSDocScannerState {
  if (hasFailed(self)) return rejectedState(self);
  scanFrom(self, from);
  takeScannerErrors(self);
  return state(self);
}

function parserParseJsdocType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  at: JSDocScannerState,
): [TypeExpr, JSDocScannerState] {
  const pos = at.start >>> 0;
  const first = beginFirstParse(self);
  const parsed = jsdocType(self, at);
  const shape =
    !parsed.hasDots && !parsed.hasEquals
      ? shapeOf(self, parsed.ty, pos)
      : parsed.hasDots && !parsed.hasEquals
        ? TYPE_SHAPE_VARIADIC
        : !parsed.hasDots && parsed.hasEquals
          ? TYPE_SHAPE_OPTIONAL
          : TYPE_SHAPE_VARIADIC | TYPE_SHAPE_OPTIONAL;
  let after = endFirstParse(self, first);
  if (parsed.isMissing && !hasFailed(self)) after = at;
  const expr = new TypeExpr(at, pos, shape);
  return [expr, after];
}

function parserParseTypeArguments<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  at: JSDocScannerState,
): [JSDocScannerState | null, JSDocScannerState] {
  if (at.token !== JSDocToken.LessThan) return [null, at];
  const first = beginFirstParse(self);
  jsdocTypeArguments(self, at);
  const after = endFirstParse(self, first);
  return [at, after];
}

function parserParseExpression<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  at: JSDocScannerState,
): JSDocScannerState {
  "use inline";
  const first = beginFirstParse(self);
  resume(self, at);
  self.expression();
  return endFirstParse(self, first);
}

function parserParseModifiers<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  at: JSDocScannerState,
  modifiers: Pinned<Vec<[Flags, u32]>>,
): JSDocScannerState {
  resume(self, at);
  const base = self.s.modifiers.length;
  stmtModifiers(self, ModifiersOf.TypeParameter);
  takeScannerErrors(self);
  const ownModifiers: Lasting<Modifier[]> =
    base <= self.s.modifiers.length ? subarray(self.s.modifiers.room, base, self.s.modifiers.length) : [];
  const hasAny = ownModifiers.length !== 0;
  for (const modifier of ownModifiers) {
    const kind = modifier.kind;
    if (kind.kind === ModifierKindTag.Keyword) {
      const flag = kind.value;
      modifiers.push([flag, modifier.pos]);
    }
  }
  self.s.modifiers.truncate(base);
  if (hasAny || hasFailed(self)) return state(self);
  return at;
}

function parserParseImportTag<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  at: JSDocScannerState,
): [JsdocImport, JSDocScannerState] {
  // `parseModuleSpecifier` reports it without consuming the token.
  if (isJsdocOnlyToken(at)) {
    parserParseErrorAt(self, 1109, at.staleStart, at.pos, []);
    const import_ = new JsdocImport(false, at);
    return [import_, at];
  }
  const first = beginFirstParse(self);
  const hasClause = jsdocImport(self, at)[2];
  const after = endFirstParse(self, first);
  const import_ = new JsdocImport(hasClause, at);
  return [import_, after];
}

function parserParseErrorAt<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  code: u32,
  start: usize,
  end: usize,
  args: Lasting<Bytes[]>,
): void {
  // `errorsAt` is keyed by the lexer's token, which doesn't move while the comment reader scans.
  self.errorsAt = [0xffffffff, 0];
  const at: [u32, u32] = start === end ? [start >>> 0, DIAGNOSTIC_NO_LENGTH] : [start >>> 0, end >>> 0];
  const before = self.f.diagnostics.length;
  recoverError(self, code, at, args);
  // `parseTypedefTag` adds this related info without a location.
  if (code === 8033 && self.f.diagnostics.length > before) {
    const last = self.f.diagnostics.length - 1;
    if (self.f.diagnostics.length > 0) {
      const error = self.f.diagnostics.room[last];
      if (error.code === code) {
        const related = pinned(Diagnostic.new(DiagnosticKind.Parse, [0, 0], 8034, []));
        error.related.push(related);
      }
    }
  }
}

function parserMark<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): usize {
  "use inline";
  takeScannerErrors(self);
  return self.f.diagnostics.length;
}

function parserRewind<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, mark: usize): void {
  "use inline";
  self.lx.errors.length = 0;
  self.f.diagnostics.truncate(mark);
}

/** The lexer's `ScannerState`. */
function state<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): JSDocScannerState {
  if (hasFailed(self)) return rejectedState(self);
  return new JSDocScannerState(
    tokenOf(self.lx.token),
    self.lx.fullStart,
    self.lx.start,
    self.lx.start,
    /* pos */ self.lx.end,
    /* hasPrecedingLineBreak */ self.lx.newlineBefore,
    /* isFromScan */ true,
  );
}

/** The state to return once the file is rejected. It makes the reader skip the rest of the comment. */
function rejectedState<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): JSDocScannerState {
  const end = self.lx.src.length;
  return new JSDocScannerState(
    JSDocToken.EndOfFile,
    /* fullStart */ end,
    /* start */ end,
    /* staleStart */ end,
    /* pos */ end,
    /* hasPrecedingLineBreak */ false,
    /* isFromScan */ true,
  );
}

/** `Scan`, starting at `pos`. The lexer's current token isn't necessarily the one before `pos`. */
function scanFrom<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, pos: usize): void {
  "use inline";
  self.lx.end = pos >>> 0;
  self.lx.hasEscape = false;
  self.lx.next();
}

/** Makes `at` the lexer's current token. */
function resume<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, at: JSDocScannerState): void {
  if (hasFailed(self)) return;
  // Scan from the token's start, not its full start. Whether a `*` in the preceding trivia was skipped depends on
  // what `skipsJsdocAsterisks` was when the token was first scanned.
  scanFrom(self, at.start);
  self.lx.fullStart = at.fullStart >>> 0;
  self.lx.newlineBefore = at.hasPrecedingLineBreak;
  if (at.isFromScan || hasFailed(self) || self.lx.end === at.pos) return;
  // Keep the token that `ScanJSDocToken` returned. Its words can contain `-`, and such a word isn't a keyword.
  // Its punctuation tokens are one character long.
  const token = at.token;
  let t: TokenT;
  switch (token) {
    case JSDocToken.Identifier:
      t = TokenT.Identifier;
      break;
    case JSDocToken.Dot:
      t = TokenT.Dot;
      break;
    case JSDocToken.LessThan:
      t = TokenT.LessThan;
      break;
    case JSDocToken.Equals:
      t = TokenT.Equals;
      break;
    case JSDocToken.Asterisk:
      t = TokenT.Asterisk;
      break;
    default:
      return;
  }
  self.lx.token = t as TokenT;
  self.lx.end = at.pos >>> 0;
  if (at.token === JSDocToken.Identifier) {
    const src = self.lx.src;
    const word = at.start <= at.pos && at.pos <= src.length ? cut(src, at.start, at.pos) : NOTHING;
    self.lx.atom = atom(self, cowDeref_U8s(unescapedIdentifier(word)));
  }
}

function beginFirstParse<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): FirstParse {
  "use inline";
  const checkpoint = pinned(parserCheckpoint(self));
  return new FirstParse(checkpoint, self.f.diagnostics.length);
}

/** Drops what was built since `beginFirstParse`. Returns the lexer's state at the end of the parse. */
function endFirstParse<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  first: FirstParse,
): JSDocScannerState {
  self.lx.skipsJsdocAsterisks = false;
  takeScannerErrors(self);
  const after = state(self);
  const from = Math.min(first.diagnostics, self.f.diagnostics.length);
  const reported = pinned(self.f.diagnostics.splitOff(from));
  // `checkTypeReferenceNode`: `A.<T>` is `A<T>` in a JSDoc comment.
  reported.retain(it => it.kind === DiagnosticKind.Parse && it.code !== 8020);
  rollback(self, first.checkpoint);
  self.f.diagnostics.add(reported.all());
  reported.length = 0;
  // `rollback` moved the lexer, so put the token back at the end of the text.
  const why = self.lx.rejection;
  if (why !== null) self.lx.reject(why);
  return after;
}

/**
 * Filters the diagnostics reported since the file had `from` of them, which are about reparsed nodes. Keeps only
 * the ones the checker reports.
 */
function keepCheckerErrors<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  from: usize,
  reach: Reach,
): void {
  takeScannerErrors(self);
  if (self.f.diagnostics.length <= from) return;
  const reported = pinned(self.f.diagnostics.splitOff(from));
  reported.retain(it => {
    let holds = it.code !== 8020;
    if (holds) {
      switch (it.kind) {
        case DiagnosticKind.Grammar:
          holds = reach === Reach.Checked;
          break;
        case DiagnosticKind.Checker:
          holds = reach !== Reach.Unvisited;
          break;
        default:
          holds = false;
          break;
      }
    }
    return holds;
  });
  for (const item of reported.all()) item.class_ = classInComment(item.kind);
  self.f.diagnostics.add(reported.all());
  reported.length = 0;
}

/** `parseJSDocType`, at the token `at`. */
function jsdocType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, at: JSDocScannerState): JsDocType {
  // `parseTypeReference` at a token that can't start a type, or at the end: the name is missing
  // (`createIdentifierWithDiagnostic`), and the token isn't consumed.
  const isAtEnd = !at.isFromScan && at.token === JSDocToken.EndOfFile;
  if (isJsdocOnlyToken(at) || isAtEnd) {
    if (isAtEnd) parserParseErrorAt(self, 1110, at.fullStart, at.fullStart, []);
    else parserParseErrorAt(self, 1110, at.staleStart, at.pos, []);
    const pos = at.fullStart >>> 0;
    const all: Lasting<[u32, u32][]> = [[empty, pos]];
    const start = self.f.names.length;
    for (const [text, packedPos] of all) self.f.names.push(new Name(text, packedPos));
    const names = self.f.names.all();
    const from = start + 1;
    for (let i = from; i < names.length; i++) names[i] = names[i].withPackedPos((names[i].packedPos | NAME_QUALIFIED) >>> 0);
    const name = Span.new<NameId>(start, self.f.names.length - start);
    const args = EMPTY_ID_LIST;
    return new JsDocType(
      addType(self, { kind: TypeNodeKindTag.Ref, name, args }, pos, pos),
      /* hasDots */ false,
      /* hasEquals */ false,
      /* isMissing */ true,
    );
  }
  self.lx.skipsJsdocAsterisks = true;
  resume(self, at);
  const hasDots = eat(self, TokenT.DotDotDot);
  const ty = typeOrTypePredicate(self);
  self.lx.skipsJsdocAsterisks = false;
  return new JsDocType(ty, hasDots, eat(self, TokenT.Equals), /* isMissing */ false);
}

/**
 * Returns the facts that are kept about the node `ty`, which `parseJSDocType` parsed starting at `pos`, with no
 * `...` and no `=`.
 */
function shapeOf<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, ty: TypeNodeId, pos: u32): TypeShape {
  if (ty >= self.f.types.length) return 0;
  const node = self.f.types.room[ty];
  let shape: TypeShape = 0;
  const kind = node.kind;
  if (kind.kind === TypeNodeKindTag.Array) {
    shape |= TYPE_SHAPE_ARRAY;
  } else if (kind.kind === TypeNodeKindTag.Ref) {
    const { name, args } = kind;
    if (name.len === 1) {
      const [from, to]: [usize, usize] = name.range();
      const [from2, to2]: [usize, usize] = name.range();
      if (from2 < to2 && (self.f.names.room[from2].text === KNOWN_Array || self.f.names.room[from2].text === ReadonlyArray)) {
        shape |= TYPE_SHAPE_ARRAY_REFERENCE;
      } else if (from2 < to2 && self.f.names.room[from2].text === KNOWN_const && args.isEmpty() && node.pos === pos) {
        // A `ParenthesizedType` has no node of its own. It starts before its type's node.
        shape |= TYPE_SHAPE_CONST;
      }
    }
  }
  // `isObjectOrObjectArrayTypeReference`
  let element = node;
  for (;;) {
    const kind = element.kind;
    if (kind.kind !== TypeNodeKindTag.Array) break;
    const inner = kind.value;
    if (inner < self.f.types.length) {
      const inner2 = self.f.types.room[inner];
      element = inner2;
    } else {
      return shape;
    }
  }
  const elementKind = element.kind;
  let isObject: boolean;
  if (elementKind.kind === TypeNodeKindTag.Keyword && elementKind.value === Keyword.Object) {
    isObject = true;
  } else if (elementKind.kind === TypeNodeKindTag.Ref) {
    const name = elementKind.name;
    isObject = elementKind.args.isEmpty();
    if (isObject) {
      const [from, to]: [usize, usize] = name.range();
      const all: Lasting<u32[]> = [KNOWN_Object];
      const count = to - from;
      isObject = count === 1 && allFrom(0, count, i => self.f.names.room[from + i].text === all[i]);
    }
  } else {
    isObject = false;
  }
  if (isObject) shape |= TYPE_SHAPE_OBJECT_OR_OBJECT_ARRAY;
  return shape;
}

/** `parseTypeArguments` between the two `SetSkipJSDocLeadingAsterisks` calls, at the `<` token `at`. */
function jsdocTypeArguments<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  at: JSDocScannerState,
): IdList<TypeNodeId> {
  "use inline";
  self.lx.skipsJsdocAsterisks = true;
  resume(self, at);
  const list = typeArguments(self);
  self.lx.skipsJsdocAsterisks = false;
  return list;
}

/**
 * `parseImportTag`, from `afterImportTagPos` to `tryParseImportAttributes`, at the token `at`. Returns the
 * declaration (not yet added to the file), the start of the token after it, and `importClause != nil`.
 */
function jsdocImport<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  at: JSDocScannerState,
): [SemaHirImport, u32, boolean] {
  const clauseStart = at.start >>> 0;
  const imports = self.f.imports.length;
  resume(self, at);
  let default_: SemaAtom = ATOM_NONE;
  let defaultPos: u32 = 0;
  if (isIdentifier(self)) {
    default_ = self.lx.atom;
    defaultPos = self.lx.start;
    nextAfterName(self);
  }
  let namespace: SemaAtom = ATOM_NONE;
  let namespacePos: u32 = 0;
  let namespaceStart: u32 = 0;
  let hasNamedImports: boolean = false;
  let clauseEnd: u32 = 0;
  const specs = self.s.importSpecs.length;
  // `tryParseImportClause`
  const hasClause = atomIsSome(default_) || self.lx.token === TokenT.Asterisk || self.lx.token === TokenT.OpenBrace;
  if (hasClause) {
    // `parseImportClause`
    if (atomIsNone(default_) || eat(self, TokenT.Comma)) {
      self.lx.skipsJsdocAsterisks = true;
      if (self.lx.token === TokenT.Asterisk) {
        // `parseNamespaceImport`
        namespaceStart = self.lx.start;
        next(self);
        expect(self, TokenT.As);
        const [lhs, lhs2]: [SemaAtom, u32] = identifierOfDeclaration(self);
        namespace = lhs;
        namespacePos = lhs2;
      } else {
        hasNamedImports = true;
        jsdocNamedImports(self);
      }
      self.lx.skipsJsdocAsterisks = false;
    }
    clauseEnd = self.lx.fullStart;
    expect(self, TokenT.From);
  }
  // `parseModuleSpecifier`
  const specifier = self.lx.start;
  let spec: SemaAtom = ATOM_NONE;
  if (self.lx.token === TokenT.String) {
    spec = self.lx.atom;
    next(self);
  } else {
    const expression = self.expression();
    if (!hasFailed(self)) {
      stringLiteralExpected(self, expression, specifier);
      self.f.specifierExpressions.push(expression);
    }
  }
  const attributesBase = self.f.importAttributes.length;
  const mode = importAttributesOfDeclaration(self, false);
  const attributes = attributesSince(self, attributesBase);
  self.lx.skipsJsdocAsterisks = false;
  // The specifiers store the index the declaration was expected to get.
  if (self.f.imports.length !== imports) reject(self, Rejection.Unsupported);
  if (atomIsSome(spec)) self.f.specifierUses.push(new SpecifierUse(spec, /* pos */ specifier, SpecifierKind.Import, mode));
  const start = self.f.importSpecs.length;
  const items: Lasting<ImportSpec[]> =
    specs <= self.s.importSpecs.length ? subarray(self.s.importSpecs.room, specs, self.s.importSpecs.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.importSpecs.length < self.f.importSpecs.capacity()) {
          self.f.importSpecs.push(only);
          if (self.s.importSpecs.length > 0) self.s.importSpecs.pop();
          break done2;
        }
      }
      self.f.importSpecs.add(items);
      self.s.importSpecs.truncate(specs);
    }
  }
  if (self.comments2) {
    const first = start < self.f.importSpecs.length ? importSpecAsNode(self.f.importSpecs.room[start], start, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start, len, (file, index) =>
        index < file.importSpecs.length ? importSpecAsNode(file.importSpecs.room[index], index, file) : null,
      );
  }
  const declaration = new SemaHirImport(
    /* spec */ spec,
    /* default_ */ default_,
    /* defaultPos */ defaultPos,
    /* namespace */ namespace,
    /* namespacePos */ namespacePos,
    clauseStart,
    /* clauseEnd */ clauseEnd,
    /* namespaceStart */ namespaceStart,
    /* named */ Span.new(start, len),
    hasNamedImports,
    /* typeOnly */ true,
    /* isDeferred */ false,
    mode,
    STMT_ID_NONE,
    attributes,
    /* loadedAs */ ATOM_NONE,
  );
  return [declaration, self.lx.start, hasClause];
}

/** `parseNamedImports`: pushes the specifiers on their stack. They belong to the next declaration that's added. */
function jsdocNamedImports<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  const declaration = self.f.imports.length;
  if (!expect(self, TokenT.OpenBrace)) return;
  const lists = enterList(self, ListKind.ImportOrExportSpecifiers);
  while (isInList(self, TokenT.CloseBrace) && isAtElement(self, ListKind.ImportOrExportSpecifiers)) {
    const element = self.lx.fullStart;
    const specifier = pinned(importOrExportSpecifier(self));
    const name = specifier.name;
    let imported: ExportName = specifier.propertyName ?? name;
    if (name.token !== TokenT.Identifier) {
      const ref = new Ref<ExportName>(imported);
      unusualNameOfImportSpecifier(self, specifier, ref);
      imported = ref.value;
    }
    // An identifier with empty text represents a string.
    if (name.token !== TokenT.String && name.text !== empty && atomIsSome(name.text))
      self.s.importSpecs.push(
        new ImportSpec(
          specifier.start,
          imported.text,
          /* local */ name.text,
          name.pos,
          specifier.isTypeOnly,
          imported.pos,
          /* end */ (name.pos + (self.lx.textOf(name.text).length >>> 0)) >>> 0,
          /* import_ */ declaration,
        ),
      );
    if (!eat(self, TokenT.Comma) && !continuesWithoutComma(self, ListKind.ImportOrExportSpecifiers, element)) break;
  }
  leaveList(self, lists);
  expect(self, TokenT.CloseBrace);
}

/** The first half of `parseJSDocComment`. `cut` is the position of the comment's `* /`. */
function enterComment<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, cut2: u32): Outer {
  // An error about the file's current token doesn't belong to the comment.
  takeScannerErrors(self);
  // `Lexer.reset` drops the comments after a mark, which would drop real comments for a mark taken inside
  // this one.
  const mark = self.lx.mark();
  const x = pinned(self.lx.comments.taken());
  const outer = pinned(
    new Outer(
      mark,
      self.lx.src,
      /* comments */ x.moved(),
      self.lx.commentDirectives.length,
      self.lx.ignoreComments.length,
      self.context,
      self.lists,
      self.errorsAt,
      self.lastNullableType,
      self.parameterQuestionPos,
      self.hasTopLevelAwait,
      enterTypescriptDialect(self),
      self.f.diagnostics.length,
      [self.s.strayDecorators.length, self.f.strayDecorators.length],
    ),
  );
  self.lx.setSrc(cut2 <= outer.src.length ? cut(outer.src, 0, cut2) : outer.src);
  // The top level isn't an await context until the file is known to be a module.
  const context = hasContext(self, TOP_LEVEL);
  const inherited = context ? YIELD | AMBIENT | TOP_LEVEL : YIELD | AMBIENT | AWAIT;
  self.context = (self.context & inherited) | TYPE;
  // `PCJSDocComment`: like `PCJsxChildren`, every token is an element of it, so no list skips a token.
  self.lists = 0x400000;
  self.errorsAt = [0xffffffff, 0];
  self.jsdoc.isInComment = true;
  return outer.moved();
}

/** The second half of `parseJSDocComment`, without the diagnostics. */
function leaveComment<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, outer: Pinned<Outer>): void {
  self.lx.skipsJsdocAsterisks = false;
  self.lx.setSrc(outer.src);
  self.lx.reset(outer.mark);
  self.lx.comments.become(outer.comments.moved());
  self.lx.commentDirectives.truncate(outer.commentDirectives);
  self.lx.ignoreComments.truncate(outer.ignoreComments);
  self.context = outer.context;
  leaveTypescriptDialect(self, outer.dialect);
  self.lists = outer.lists;
  self.errorsAt = outer.errorsAt;
  self.lastNullableType = outer.lastNullableType;
  self.parameterQuestionPos = outer.parameterQuestionPos;
  self.hasTopLevelAwait = outer.hasTopLevelAwait;
  // `/** @import inside (@media) */`: a decorator that no class follows becomes a statement in front of the one that is being parsed.
  // A mistake in a comment of a JavaScript file stops nothing, so that statement would run.
  self.s.strayDecorators.truncate(outer.strayDecorators[0]);
  self.f.strayDecorators.truncate(outer.strayDecorators[1]);
  self.jsdoc.isInComment = false;
  const why = self.lx.rejection;
  if (why === null) return;
  if (why !== null && why === Rejection.Syntax) {
    // `Syntax` would only end the speculation in progress, and an error in a comment says nothing about that
    // speculation.
    reject(self, Rejection.Reported);
    return;
  }
  // Put the token back at the end of the whole text.
  self.lx.reject(why);
}

/** `enterComment` for the comment that contains `pos`. Returns `null` if the file is rejected. */
function enterCommentContaining<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  pos: usize,
): Pinned<Outer> | null {
  if (hasFailed(self)) return null;
  const comments = self.lx.comments;
  const started = partitionPoint(comments.room, 0, comments.length, comment => comment.pos <= pos);
  if (started >= 1) {
    const at = started - 1;
    const containing = at < comments.length ? comments.room[at] : null;
    if (containing !== null) {
      const end = containing.end;
      if (pos + 2 <= end) return pinned(enterComment(self, (end - 2) >>> 0));
    }
  }
  reject(self, Rejection.Unsupported);
  return null;
}

/** `parseJSDocComment`, for the comment from `start` to `end`, which is terminated. */
function readComment<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, start: u32, end: u32): JsDoc {
  const { src: source, stackCheck } = self.lx;
  let wasLow: boolean = false;
  const isStackLow = (): boolean => {
    const isLow = !isSafeToRecurse(stackCheck);
    wasLow = either(wasLow, isLow);
    return isLow;
  };
  const outer = pinned(enterComment(self, Math.max(end - 2, 0)));
  const doc = read(source, start, end, new ParserAsSyntax<GENERAL, COMMENTS>(self), isStackLow);
  // "move jsdoc diagnostics to jsdocDiagnostics -- for JS files only". Done once, no matter how many nodes the
  // comment is attached to.
  if (self.f.diagnostics.length > outer.diagnostics) {
    if (self.f.isJs && !self.jsdoc.attached.all().includes(start)) {
      self.jsdoc.attached.push(start);
      const all = self.f.diagnostics.all();
      for (let i = outer.diagnostics; i < all.length; i++) {
        const error = all[i];
        error.kind = DiagnosticKind.JsDoc;
        error.class_ = classInComment(error.kind);
      }
    } else {
      self.f.diagnostics.truncate(outer.diagnostics);
    }
  }
  leaveComment(self, outer);
  if (wasLow) reject(self, Rejection.TooDeep);
  return doc;
}

/** `addDeepCloneReparse` for a type expression's type. Returns `NONE` only if the file is rejected. */
export function reparseJsdocType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  expr: TypeExpr,
  reach: Reach,
): TypeNodeId {
  const outer = enterCommentContaining(self, expr.entry.start);
  if (outer === null) return TYPE_NODE_ID_NONE;
  const parsed = jsdocType(self, expr.entry);
  keepCheckerErrors(self, outer.diagnostics, reach);
  leaveComment(self, outer);
  let ty: TypeNodeId = parsed.ty;
  if (ty >= self.f.types.length) return TYPE_NODE_ID_NONE;
  const end = self.f.types.room[ty].end;
  if (hasFailed(self)) return TYPE_NODE_ID_NONE;
  // `parseJSDocType`
  if ((expr.shape & TYPE_SHAPE_VARIADIC) === TYPE_SHAPE_VARIADIC) {
    const kind: TypeNodeKind = { kind: TypeNodeKindTag.JSDoc, ty, what: JSDocTypeKind.Variadic, isPostfix: false };
    ty = addType(self, kind, expr.pos, end);
  }
  if ((expr.shape & TYPE_SHAPE_OPTIONAL) === TYPE_SHAPE_OPTIONAL) {
    const kind: TypeNodeKind = { kind: TypeNodeKindTag.JSDoc, ty, what: JSDocTypeKind.Optional, isPostfix: true };
    ty = addType(self, kind, expr.pos, end);
  }
  return ty;
}

/** The same for the type arguments after a class name. */
export function reparseJsdocTypeArguments<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  args: JSDocScannerState,
): IdList<TypeNodeId> {
  const outer = enterCommentContaining(self, args.start);
  if (outer === null) return EMPTY_ID_LIST;
  const list = jsdocTypeArguments(self, args);
  keepCheckerErrors(self, outer.diagnostics, Reach.Checked);
  leaveComment(self, outer);
  return list;
}

/**
 * `NewJSImportDeclaration` for an `@import` tag that has a clause. `tag` is `node.Loc`. Returns `NONE` only if the
 * file is rejected.
 */
export function reparseJsdocImport<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  import_: JsdocImport,
  tag: TextRange,
  reach: Reach,
): StmtId {
  const outer = enterCommentContaining(self, import_.entry.start);
  if (outer === null) return STMT_ID_NONE;
  const declaration = jsdocImport(self, import_.entry)[0];
  keepCheckerErrors(self, outer.diagnostics, reach);
  leaveComment(self, outer);
  if (hasFailed(self)) return STMT_ID_NONE;
  const declaration2 = fileInAddImport(self.f, declaration);
  const statement = fileInStmt(self.f, { kind: StmtKindTag.Import, value: declaration2 }, tag.pos);
  self.f.stmts.room[statement] = self.f.stmts.room[statement].withLoc(tag);
  return statement;
}

/**
 * Returns the JSDoc comments of the node whose first token is at `token` and whose full start is `fullStart`.
 * `withTrailing` includes the comments on the previous token's line (`GetTrailingCommentRanges`).
 */
function jsdocBefore<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  token: u32,
  fullStart: u32,
  withTrailing: boolean,
): Attached {
  const src = self.lx.src;
  const attached = pinned(new Attached(/* docs */ new Vec<JsDoc>(64), /* lastHasTags */ false, /* range */ null, /* hasSeeOrLink */ false));
  // `GetLeadingCommentRanges`: the comments after the first line break, or after the start of the file.
  let isCollecting: boolean = withTrailing || fullStart === 0;
  let index: usize = partitionPoint(self.lx.comments.room, 0, self.lx.comments.length, comment => comment.pos < fullStart);
  // The end of the previous comment, or of the previous token.
  let before: usize = fullStart;
  for (;;) {
    if (index >= self.lx.comments.length) break;
    const start = self.lx.comments.room[index].pos;
    const end = self.lx.comments.room[index].end;
    if (start >= token) break;
    if (hasFailed(self)) break;
    index++;
    const comment = start <= end && end <= src.length ? cut(src, start, end) : NOTHING;
    const more = containsJsLineBreak(before <= start && start <= src.length ? cut(src, before, start) : NOTHING);
    isCollecting ||= more;
    before = end;
    const isJsdoc = isJsdocLike(comment);
    // In JavaScript every comment is read, and nothing needs `SEE_OR_LINK`.
    const found = isJsdoc && !self.f.isJs ? JSDOC_LIKE | scanJsdocCommentForTags(comment) : JSDOC_LIKE;
    attached.hasSeeOrLink ||= (found & SEE_OR_LINK) !== 0;
    if (!isCollecting || !isJsdoc) {
      // A line comment ends with its line.
      isCollecting ||= startsWithText(comment, "//");
      continue;
    }
    const range = attached.range;
    attached.range = new TextRange(range !== null ? range.pos : start, end);
    attached.lastHasTags = false;
    if ((found & self.jsdoc.wanted) !== 0 && canHaveTags(comment)) {
      const doc = readComment(self, start, end);
      attached.lastHasTags = doc.tags.length !== 0;
      attached.docs.push(doc);
    }
  }
  return attached.moved();
}

/** `withJSDoc` for the node `host` whose first token is at `token` and whose full start is `fullStart`. */
function withJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  token: u32,
  fullStart: u32,
  withTrailing: boolean,
  host: Ref<Host>,
): void {
  // The shortest JSDoc comment is `/***/`.
  if (self.jsdoc.isInComment || hasFailed(self) || Math.max(token - fullStart, 0) < 5) return;
  const trivia = fullStart <= token && token <= self.lx.src.length ? cut(self.lx.src, fullStart, token) : null;
  if (!containsChar(trivia ?? NOTHING, ch("/"))) return;
  if (isTooDeep(self)) return;
  const attached = pinned(jsdocBefore(self, token, fullStart, withTrailing));
  if (self.f.isJs) {
    const comments = attached.range;
    if (comments !== null) {
      const all = attached.docs.all();
      let firstSatisfiesTag: Pinned<SyntaxTag> | null = null;
      outer: for (const part of all) {
        for (const tag of part.tags.all()) {
          if (tag.kind.kind === TagKindTag.Satisfies) {
            firstSatisfiesTag = tag;
            break outer;
          }
        }
      }
      self.f.jsdocHosts.push(new JsDocHost(token, comments, firstSatisfiesTag !== null ? firstSatisfiesTag.namePos : 0xffffffff));
    }
  }
  if (attached.docs.length !== 0) reparseTags(self, host, attached);
}

/** `parseSourceFileWorker`: the end of the file can have comments too. `reparsed` is the `from` of `listReparsed`. */
export function endOfFileJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, reparsed: usize): void {
  "use cold";
  const token = self.f.sourceLen;
  withJsdoc(self, token, self.lx.fullStart, false, new Ref<Host>({ kind: HostKind.Other }));
  listReparsed(self, reparsed);
}

/** `withJSDoc` for a statement. */
export function statementJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, id: StmtId): void {
  "use cold";
  if (id >= self.f.stmts.length) return;
  const kind = self.f.stmts.room[id].kind;
  const start = self.f.stmts.room[id].start;
  const loc = self.f.stmts.room[id].loc;
  let host2: Host;
  switch (kind.kind) {
    case StmtKindTag.Var: {
      const decls = kind.value;
      // `parseExpressionOrLabeledStatement`: "do not parse the same jsdoc twice"
      host2 = { kind: HostKind.VariableStatement, value: decls };
      break;
    }
    case StmtKindTag.Expr:
      if (start < self.lx.src.length && self.lx.src[start] === ch("(")) return;
      host2 = { kind: HostKind.ExpressionStatement, value: id };
      break;
    case StmtKindTag.Return:
      host2 = { kind: HostKind.ReturnStatement, value: id };
      break;
    case StmtKindTag.Fn: {
      const func = kind.value;
      host2 = { kind: HostKind.Function, value: func };
      break;
    }
    case StmtKindTag.Class: {
      const class_ = kind.value;
      host2 = { kind: HostKind.Class, value: class_ };
      break;
    }
    case StmtKindTag.ExportDefault:
    case StmtKindTag.ExportAssign:
      host2 = { kind: HostKind.ExportAssignment, value: id };
      break;
    default:
      host2 = { kind: HostKind.Other };
  }
  let host = host2 as Host;
  const ref = new Ref<Host>(host);
  withJsdoc(self, start, loc.pos, false, ref);
  host = ref.value;
}

/** `parseCaseClause`, `parseDefaultClause`: for the clause that starts at `pos`. */
export function clauseJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, pos: u32): void {
  "use cold";
  const fullStart = fullStartBefore(self.lx.comments.all(), pos);
  withJsdoc(self, pos, fullStart, false, new Ref<Host>({ kind: HostKind.Other }));
}

/** `parseVariableDeclarationWorker` */
export function variableDeclarationJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  id: VarDeclId,
): void {
  "use cold";
  if (id >= self.f.varDecls.length) return;
  const pat = self.f.varDecls.room[id].pat;
  const loc = self.f.varDecls.room[id].loc;
  if (pat >= self.f.pats.length) return;
  const pos = self.f.pats.room[pat].pos;
  withJsdoc(self, pos, loc.pos, true, new Ref<Host>({ kind: HostKind.VariableDeclaration, value: id }));
}

/** The same for each declaration in a list. */
export function variableDeclarationsJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  decls: Span<VarDeclId>,
): void {
  "use cold";
  const from = decls.start;
  const end = (decls.start + decls.len) >>> 0;
  for (let i = from; i < end; i++) {
    const id = scopeIdFrom(i);
    variableDeclarationJsdoc(self, id);
  }
}

/** `parseParameterEx`, for each parameter in a list. The checker doesn't read a parameter's tags. */
export function parametersJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  params: Span<ParamId>,
): void {
  "use cold";
  if (!self.f.isJs || self.jsdoc.isInComment) return;
  const from = params.start;
  const end = (params.start + params.len) >>> 0;
  for (let i = from; i < end; i++) {
    const id = scopeIdFrom(i);
    if (id < self.f.params.length) {
      const pos = self.f.params.room[id].pos;
      const loc = self.f.params.room[id].loc;
      withJsdoc(self, pos, loc.pos, true, new Ref<Host>({ kind: HostKind.Parameter, value: id }));
    }
  }
}

/**
 * `parseClassElement`, for `member`, which isn't on the member stack yet. Its modifiers are on the modifier stack
 * from `firstModifier` on.
 */
export function memberJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  member: Ref<Member>,
  firstModifier: usize,
): void {
  "use cold";
  const firstOverload = self.s.members.length;
  const modifiersEnd = self.s.modifiers.length;
  let host: Host = { kind: HostKind.ClassMember, value: member.value } as Host;
  const ref = new Ref<Host>(host);
  withJsdoc(self, member.value.start, member.value.loc.pos, false, ref);
  host = ref.value;
  if (host.kind === HostKind.ClassMember) member.value = host.value;
  const overloads = Math.max(self.s.members.length - firstOverload, 0);
  if (overloads === 0) return;
  // An overload gets the keyword modifiers from the source, but not the ones from tags, and no decorators.
  const sourceModifiers =
    firstModifier <= modifiersEnd && modifiersEnd <= self.s.modifiers.length
      ? subarray(self.s.modifiers.room, firstModifier, modifiersEnd)
      : null;
  const sourceModifiers2: Lasting<Modifier[]> = sourceModifiers !== null ? sourceModifiers : [];
  const keywords = pinned(new Vec<Modifier>(64));
  for (const item of sourceModifiers2) {
    if (item.kind.kind !== ModifierKindTag.Keyword) continue;
    keywords.push(item);
  }
  const decorators = sourceModifiers2.length - keywords.length;
  const list = keywords.length === 0 ? EMPTY_SPAN : fileInAddModifiers(self.f, keywords.all());
  const members = self.s.members.all();
  for (let i = firstOverload; i < members.length; i++) members[i] = members[i].withModifiers(list);
  // The member's decorators are recorded under its index, which now belongs to the first overload.
  const firstDecorator = Math.max(self.s.decorators.length - decorators, 0);
  const all = self.s.decorators.all();
  for (let i = firstDecorator; i < all.length; i++) all[i] = [(all[i][0] + (overloads >>> 0)) >>> 0, all[i][1]];
}

/** The same for the static block that starts at `start`. Tags don't change it. */
export function staticBlockJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, start: Start): void {
  "use cold";
  let host: Host = {
    kind: HostKind.ClassMember,
    value: new Member(
      MemberKind.StaticBlock,
      { kind: PropKeyKind.None },
      FLAGS_STATIC,
      TYPE_NODE_ID_NONE,
      /* init */ EXPR_ID_NONE,
      /* func */ FN_ID_NONE,
      start.pos,
      start.pos,
      /* loc */ new TextRange(start.full, self.lx.fullStart),
      /* modifiers */ EMPTY_SPAN,
    ),
  } as Host;
  const ref = new Ref<Host>(host);
  withJsdoc(self, start.pos, start.full, false, ref);
  host = ref.value;
}

/** `parseClassElement`: a `;` is a member and has its own comments. The `;` is the previous token. */
export function semicolonJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  const semicolon = Math.max(self.lx.fullStart - 1, 0);
  const fullStart = fullStartBefore(self.lx.comments.all(), semicolon);
  withJsdoc(self, semicolon, fullStart, false, new Ref<Host>({ kind: HostKind.Other }));
}

/**
 * `parseParenthesizedExpression`, for `expression` after the `(` at `open`. Returns the expression that's inside
 * the parentheses afterwards. The checker doesn't read its tags.
 */
export function parenthesizedJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  open: u32,
  expression: ExprId,
): ExprId {
  "use cold";
  if (!self.f.isJs) return expression;
  const fullStart = fullStartBefore(self.lx.comments.all(), open);
  let host: Host = { kind: HostKind.Parenthesized, value: expression } as Host;
  const ref = new Ref<Host>(host);
  withJsdoc(self, open, fullStart, true, ref);
  host = ref.value;
  if (host.kind === HostKind.Parenthesized) return host.value;
  return expression;
}

/** `withJSDoc` for the function expression or arrow function that starts at `start`. */
export function functionJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  func: FnId,
  start: u32,
): void {
  "use cold";
  const fullStart = fullStartBefore(self.lx.comments.all(), start);
  withJsdoc(self, start, fullStart, true, new Ref<Host>({ kind: HostKind.Function, value: func }));
}

/** `withJSDoc` for the class expression that starts at `start`, which is its first decorator if it has one. */
export function classJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  class_: ClassId,
  start: u32,
): void {
  "use cold";
  const fullStart = fullStartBefore(self.lx.comments.all(), start);
  withJsdoc(self, start, fullStart, false, new Ref<Host>({ kind: HostKind.Class, value: class_ }));
}

/** `parseObjectLiteralElement`, for `prop`, which is about to be pushed on the property stack. */
export function propertyJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, prop: Prop): Prop {
  "use cold";
  const fullStart = fullStartBefore(self.lx.comments.all(), prop.start);
  let host: Host = { kind: HostKind.Property, first: prop, second: TYPE_NODE_ID_NONE } as Host;
  const ref = new Ref<Host>(host);
  withJsdoc(self, prop.start, fullStart, false, ref);
  host = ref.value;
  if (host.kind !== HostKind.Property) return prop;
  const { first: documented, second: ty } = host;
  if (typeNodeIdIsSome(ty)) {
    const index = self.s.props.length;
    self.jsdoc.propertyTypes.push([index, ty]);
  }
  return documented;
}

/**
 * Call once the properties on the stack from `base` on have become `props`. Moves their `@type` types into the
 * file.
 */
export function takePropertyTypes<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  base: usize,
  props: Span<PropId>,
): void {
  "use cold";
  while (self.jsdoc.propertyTypes.length > 0) {
    const index = self.jsdoc.propertyTypes.room[self.jsdoc.propertyTypes.length - 1][0];
    const ty = self.jsdoc.propertyTypes.room[self.jsdoc.propertyTypes.length - 1][1];
    if (index < base) break;
    const index2 = index - base;
    if (self.jsdoc.propertyTypes.length > 0) self.jsdoc.propertyTypes.pop();
    if (index2 < props.len) {
      const owner: JsDocTypeOwner = { kind: JsDocTypeOwnerKind.Prop, value: props.at(index2) };
      self.f.jsdocTypes.push([owner, ty]);
    }
  }
}

/**
 * `parseListIndex`: statements created from tags while a statement was parsed go before it in its list. `from` is
 * how many there were when the list began.
 */
export function listReparsed<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, from: usize): void {
  "use cold";
  const created: Lasting<StmtId[]> =
    from <= self.jsdoc.reparsed.length ? subarray(self.jsdoc.reparsed.room, from, self.jsdoc.reparsed.length) : [];
  for (const item of created) self.s.ids.push(item);
  self.jsdoc.reparsed.truncate(from);
}

/**
 * The same for `PCSwitchClauseStatements`: type aliases and imports are left for the list that contains the
 * `switch`.
 */
export function listReparsedOfClause<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  from: usize,
): void {
  "use cold";
  const file = self.f;
  const ids = self.s.ids;
  let index: usize = 0;
  self.jsdoc.reparsed.retain(given => {
    index++;
    const stmt = given < file.stmts.length ? file.stmts.room[given] : null;
    const isLeftForOuterList = stmt !== null && (stmt.kind.kind === StmtKindTag.TypeAlias || stmt.kind.kind === StmtKindTag.Import);
    if (index > from && !isLeftForOuterList) {
      ids.push(given);
      return false;
    }
    return true;
  });
}

/** Used by `checkpoint`. */
export function jsdocLens<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Pinned<Lens> {
  "use inline";
  if (readsJsdoc(self)) return Lens.of(self.jsdoc, self.f);
  return Lens.default();
}

/** Used by `rollback`. */
export function rollbackJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  to: Pinned<Checkpoint>,
): void {
  "use inline";
  to.jsdoc.restore(self.jsdoc, self.f, to.file.fns);
}

/** Call once the file is parsed. Sorts the lists about its comments. */
export function finishJsdoc<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  if (self.f.isJs) {
    const x = pinned(self.lx.jsdocAsterisks.taken());
    self.f.jsdocAsterisks.become(x);
    finishJsdocLists(self.f, self.lx.src, self.lx.comments.all());
  }
}
