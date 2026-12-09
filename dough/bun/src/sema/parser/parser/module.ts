"use on demand";
"use among threads";
import { NOTHING, cut, isText } from "../../../../rust/bytes.ts";
import { Ref, holdsFor } from "../../../../rust/core.ts";
import { Vec, filled, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import { ATOM_NONE, type SemaAtom, atomIsKeywordIdentifier, atomIsSome, empty } from "../../atom.ts";
import { DiagnosticClass } from "../../check/aot/diagnostic-class.ts";
import {
  DIAGNOSTIC_NO_LENGTH,
  Diagnostic,
  DiagnosticKind,
  EMPTY_SPAN,
  EXPORT_ASSIGNMENT,
  EXPR_ID_NONE,
  Export,
  ExportSpec,
  type ExportSpecId,
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_EXPORT,
  FLAGS_TYPE_ONLY,
  type Flags,
  type IdList,
  Import,
  ImportEquals,
  type ImportEqualsTarget,
  ImportEqualsTargetKind,
  ImportSpec,
  type ImportSpecId,
  NAME_QUALIFIED,
  Name,
  type NameId,
  NameKind,
  Prop,
  type PropId,
  PropKeyKind,
  PropKind,
  ResolutionMode,
  STMT_ID_NONE,
  Span,
  SpecifierKind,
  SpecifierUse,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  exprIdIsSome,
  fileInAddExport,
  fileInAddImport,
  fileInAddImportEquals,
  stmtIdFrom,
} from "../../hir.ts";
import type { FileInGrowable } from "../../node.ts";
import { Rejection } from "../index.ts";
import { exportSpecAsNode, finishListElements, finishName, importSpecAsNode, popExpr, propAsNode, unfinishName } from "./comments.ts";
import { Declares, declare } from "./declared.ts";
import type { Parser } from "./expr.ts";
import {
  AWAIT,
  DISALLOW_IN,
  TOP_LEVEL,
  YIELD,
  ambient,
  eat,
  enterContext,
  expect,
  fail,
  firstParseIsOff,
  flag,
  hasContext,
  hasFailed,
  identifier,
  isFlow,
  isIdentifier,
  isInList,
  next,
  nextAfterName,
  nextAfterString,
  noteIdentifier,
  peek,
  recovers,
  reject,
  report,
  semicolon,
} from "./index.ts";
import { jsError } from "./js-syntax.ts";
import { Specifier as ParserOxcSpecifier, duplicateTypeModifier, typeOnlyImportAlias, typeOnlyImportOfBoth } from "./oxc.ts";
import {
  ListKind,
  continuesWithoutComma,
  enterList,
  error,
  errorAndContinue,
  errorAtToken,
  expected,
  failUnlessRecovering,
  isAtElement,
  leaveList,
  missingName,
  outsideAwaitNames,
  rangeOfToken,
} from "./recover.ts";
import { attributesSince, flagEarlyError, flagWithClass } from "./runtime-syntax.ts";
import { type Start, addStmt, takeModifiers } from "./stmt.ts";
import { TokenT, tIsIdentifierOrKeyword, tIsReservedWord, tText } from "../token.ts";

/** A name in an import or export specifier. */
export class ExportName implements Value {
  constructor(
    readonly text: SemaAtom,
    readonly pos: u32,
    readonly token: TokenT,
  ) {}

  withText(value: SemaAtom): ExportName {
    "use inline";
    return new ExportName(value, this.pos, this.token);
  }
}

/** `ImportSpecifier`, `ExportSpecifier` */
class Specifier implements Value {
  constructor(
    public start: u32,
    readonly isTypeOnly: boolean,
    readonly propertyName: ExportName | null,
    /** End of `propertyName`. Only set when the `as` after it is the keyword, not a name. */
    readonly propertyNameEnd: u32,
    readonly name: ExportName,
    readonly end: u32,
  ) {}
}

/** Ranges of the imports and exports that aren't direct statements of the file or of a module block. */
function misplacedDeclarations(f: FileInGrowable): Vec<[u32, u32]> {
  const isWellPlaced = pinned(vecOf(filled(f.stmts.length, false)));
  const all: Lasting<IdList<StmtId>[]> = [f.body];
  const modules = f.modules.all();
  for (const part of all) {
    const [from, to]: [usize, usize] = part.range();
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(f.ids.room[i]);
      if (statement < isWellPlaced.length) isWellPlaced.room[statement] = true;
    }
  }
  for (const module of modules) {
    const [from, to]: [usize, usize] = module.body.range();
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(f.ids.room[i]);
      if (statement < isWellPlaced.length) isWellPlaced.room[statement] = true;
    }
  }
  const misplaced = pinned(new Vec<[u32, u32]>());
  const stmts = f.stmts.all();
  const isWellPlacedAll = isWellPlaced.all();
  const count = Math.min(stmts.length, isWellPlacedAll.length);
  for (let i = 0; i < count; i++) {
    const statement = stmts[i];
    const isWellPlaced = isWellPlacedAll[i];
    if (!isWellPlaced) {
      const kind = statement.kind;
      if (
        kind.kind === StmtKindTag.Import ||
        kind.kind === StmtKindTag.ImportEquals ||
        kind.kind === StmtKindTag.ExportNamed ||
        kind.kind === StmtKindTag.ExportStar
      )
        misplaced.push([statement.start, statement.loc.end]);
    }
  }
  return misplaced.moved();
}

/**
 * Attaches "The parser expected to find a '}' to match the '{' token here." at `open` to the
 * parser's last error if that's a 1005, even when it's about a different token than that `}`.
 */
function relateToOpenBrace(diagnostics: Lasting<Diagnostic[]>, open: u32): void {
  let last: Pinned<Diagnostic> | null = null;
  for (let i = diagnostics.length - 1; i >= 0; i--) {
    const diagnostic = diagnostics[i];
    if (diagnostic.kind === DiagnosticKind.Parse) {
      last = diagnostic;
      break;
    }
  }
  if (last !== null && last.code === 1005) {
    const texts = tText(TokenT.OpenBrace);
    const texts2 = tText(TokenT.CloseBrace);
    last.related.push(Diagnostic.new(DiagnosticKind.Parse, [open, DIAGNOSTIC_NO_LENGTH], 1007, [texts, texts2]));
  }
}

/**
 * True if the file is parsed the way acorn or Babel parse it. They report as syntax errors
 * what TypeScript's parser leaves to the checker.
 */
function parsesLikeAcornOrBabel<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  return self.isEcmascript || self.options.dialect.babel;
}

/**
 * `parseModuleSpecifier` plus the import attributes after it. Returns the specifier's text and
 * records it as a reference to that module, or returns `NONE` if the token isn't a string.
 * `isTypeOnly`: after `import type` or `export type`, the only declarations whose
 * `resolution-mode` is honored.
 */
function moduleSpecifier<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: SpecifierKind,
  isExport: boolean,
  isTypeOnly: boolean,
): [SemaAtom, ResolutionMode] {
  if (self.lx.token !== TokenT.String) {
    expressionAsModuleSpecifier(self, isExport);
    return [ATOM_NONE, ResolutionMode.None];
  }
  const { atom: spec, start: pos, end } = self.lx;
  next(self);
  finishName(self, pos, end);
  let mode = importAttributesOfDeclaration(self, isExport);
  if (!isTypeOnly) mode = ResolutionMode.None as ResolutionMode;
  self.f.specifierUses.push(new SpecifierUse(spec, pos, kind, mode));
  return [spec, mode];
}

/**
 * `parseModuleSpecifier` at a token that isn't a string, plus the import attributes after it:
 * "We allow arbitrary expressions here".
 */
function expressionAsModuleSpecifier<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isExport: boolean,
): void {
  "use cold";
  if (parsesLikeAcornOrBabel(self)) {
    // oxc's earlier errors still have to be reported, so don't reject the file.
    if (recovers(self) && self.options.dialect.oxc) {
      errorAtToken(self, 1109, []);
      return;
    }
    reject(self, Rejection.Reported);
    return;
  }
  const at = self.lx.start;
  const declarations = self.f.imports.length;
  const declarations2 = self.f.exports.length;
  // `parseExportDeclaration` calls `setAwaitContext(true)`.
  const saved = self.context;
  if (isExport) self.context = (self.context | AWAIT) >>> 0;
  const expression = self.expression();
  self.context = saved;
  if (hasFailed(self)) return;
  stringLiteralExpected(self, expression, at);
  self.f.specifierExpressions.push(expression);
  checkExpressionsOfDeclaration(self, at, [declarations, declarations2]);
  importAttributesOfDeclaration(self, isExport);
  if (isExport) {
    // The declaration will be the next statement added.
    const statement = self.f.stmts.length;
    self.f.exportsFromExpressions.push([statement, expression]);
  }
}

/**
 * `checkExternalImportOrExportDeclaration` for the expression that starts at `at` where a
 * module specifier belongs. Returns false, and reports nothing, if the expression is missing.
 */
export function stringLiteralExpected<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  expression: ExprId,
  at: u32,
): boolean {
  const expr = expression < self.f.exprs.length ? self.f.exprs.room[expression] : null;
  const isMissing = expr !== null && expr.kind.kind === ExprKindTag.Missing && !self.isParenthesized(expression);
  if (!isMissing) flagWithClass(self, DiagnosticKind.Checker, DiagnosticClass.EarlyError, 1141, [at, self.lx.fullStart]);
  return !isMissing;
}

/**
 * Call after parsing the file's statements. `checkGrammarModuleElementContext` returns before
 * `checkExternalImportOrExportDeclaration` for a declaration that isn't a direct statement of the file or of a
 * module block, so this drops what `stringLiteralExpected` flagged in those.
 */
export function dropSpecifierErrorsInMisplacedDeclarations<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
): void {
  "use cold";
  const misplaced = pinned(misplacedDeclarations(self.f));
  self.f.diagnostics.retain(it => {
    return it.kind !== DiagnosticKind.Checker || it.code !== 1141 || !misplaced.all().some(x => it.start >= x[0] && it.start < x[1]);
  });
}

/**
 * Call after parsing the expressions, starting at `from`, that an import or export declaration
 * has where strings belong. `declarations`: the file's import and export counts before them.
 */
function checkExpressionsOfDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  from: u32,
  declarations: [usize, usize],
): void {
  "use cold";
  // The declaration's specifiers already store the index it was going to get.
  const hasDeclarations = !(declarations[0] === self.f.imports.length && declarations[1] === self.f.exports.length);
  // If an `await` here is a name, `reparseTopLevelAwait` reparses the import's names too.
  const topLevel = TOP_LEVEL | AWAIT;
  const to = self.lx.fullStart;
  const sourceText = from <= to && to <= self.lx.src.length ? cut(self.lx.src, from, to) : NOTHING;
  const hasAwait = firstParseIsOff(self) && (self.context & topLevel) === topLevel && contains(sourceText, letters("await"));
  if (hasDeclarations || hasAwait) reject(self, Rejection.Unsupported);
}

/** `tryParseImportAttributes`, or `parseExportDeclaration`'s equivalent. */
export function importAttributesOfDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isExport: boolean,
): ResolutionMode {
  // After an import, `with` can be on the next line. After an export, TypeScript (and only
  // TypeScript) starts a new statement at a `with` on the next line.
  const isStatement = isExport && self.lx.newlineBefore && !self.isEcmascript && !self.options.dialect.oxc;
  if (self.lx.token === TokenT.With && !isStatement) return importAttributesAfterSpecifier(self, isExport);
  if (self.lx.token === TokenT.Assert && !self.lx.newlineBefore) {
    // A syntax error in the native parser, a grammar error in TypeScript 5. `bun run` accepts it.
    if (self.options.dialect.typescript5 || self.options.compiles) {
      flag(self, DiagnosticKind.Grammar, 2880, [self.lx.start, self.lx.end], []);
    } else {
      errorAndContinue(self, 2880, rangeOfToken(self));
    }
    return importAttributesAfterSpecifier(self, isExport);
  }
  return ResolutionMode.None;
}

/** `parseImportAttributes`, at the keyword after a module specifier. */
function importAttributesAfterSpecifier<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isExport: boolean,
): ResolutionMode {
  "use inline";
  // `parseExportDeclaration` calls `setAwaitContext(true)`.
  const saved = self.context;
  if (isExport && !self.isEcmascript) self.context = (self.context | AWAIT) >>> 0;
  const mode = importAttributes(self, false);
  self.context = saved;
  return mode;
}

/**
 * `parseImportAttributes`, at `with`. Stores the attributes as an object literal and returns
 * `getResolutionModeOverride`. `isInType`: in `import("a", { with: { .. } })`, where a colon follows the
 * keyword, and where the caller may have reported another token in the keyword's place.
 */
export function importAttributes<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isInType: boolean,
): ResolutionMode {
  const keyword = self.lx.start;
  if (!isInType || self.lx.token === TokenT.With || self.lx.token === TokenT.Assert) next(self);
  if (isInType) expect(self, TokenT.Colon);
  const open = self.lx.start;
  if (!expect(self, TokenT.OpenBrace)) {
    // `parseEmptyNodeList`
    const object = self.addExpr({ kind: ExprKindTag.Object, value: EMPTY_SPAN }, open, open);
    self.f.importAttributes.push([keyword, object]);
    return ResolutionMode.None;
  }
  const declarations = self.f.imports.length;
  const declarations2 = self.f.exports.length;
  const base = self.s.props.length;
  let mode = ResolutionMode.None;
  let hasOnlyStrings: boolean = true;
  const lists = enterList(self, ListKind.ImportAttributes);
  while (isInList(self, TokenT.CloseBrace) && isAtElement(self, ListKind.ImportAttributes)) {
    // `parseImportAttribute`
    const { start: pos, fullStart: element } = self.lx;
    const token = self.lx.token;
    // `tokenIsIdentifierOrKeyword` is also true for a private name.
    if (
      token !== TokenT.String &&
      (!tIsIdentifierOrKeyword(token) || ((token as TokenT) === TokenT.PrivateIdentifier && parsesLikeAcornOrBabel(self)))
    ) {
      fail(self);
      break;
    }
    const key = self.lx.atom;
    if ((token as TokenT) === TokenT.Await && !self.isEcmascript && !self.options.dialect.oxc && !self.options.compiles) {
      noteIdentifier(self, key, pos);
      self.noteAwaitAsAName();
    }
    nextAfterName(self);
    expect(self, TokenT.Colon);
    // The checker reports anything but a string.
    const isAtString = self.lx.token === TokenT.String;
    const value = self.assignmentExpression();
    // A template without substitutions is an `ExprKind.String` too.
    const exprKind = value < self.f.exprs.length ? self.f.exprs.room[value].kind : null;
    const text = exprKind !== null && exprKind.kind === ExprKindTag.String ? exprKind.value : null;
    hasOnlyStrings &&= isAtString && text !== null;
    if (token === TokenT.String && isText(self.lx.textOf(key), "resolution-mode")) {
      // `IsStringLiteralLike`
      const text2 = text !== null && !self.isParenthesized(value) ? text : null;
      const bytes = text2 !== null ? self.lx.textOf(text2) : null;
      mode =
        bytes !== null && isText(bytes, "import")
          ? ResolutionMode.Import
          : bytes !== null && isText(bytes, "require")
            ? ResolutionMode.Require
            : ResolutionMode.None;
    }
    self.s.props.push(
      new Prop(
        PropKind.Init,
        { kind: PropKeyKind.Name, value: key },
        NameKind.Identifier,
        value,
        pos,
        /* start */ pos,
        /* end */ self.lx.fullStart,
        /* postfixToken */ 0,
      ),
    );
    if (!eat(self, TokenT.Comma) && !continuesWithoutComma(self, ListKind.ImportAttributes, element)) break;
  }
  leaveList(self, lists);
  if (!eat(self, TokenT.CloseBrace)) unclosedImportAttributes(self, open);
  if (!hasOnlyStrings && !hasFailed(self)) {
    // For a TypeScript file Prettier uses typescript-estree, which accepts any expression.
    if (!(self.isEcmascript && self.options.dialect.oxc)) {
      if (self.isEcmascript) {
        // The linter reports it with oxc's message.
        reject(self, Rejection.Reported);
      } else if (!(!(self.isEcmascript as boolean) && isInType)) {
        checkExpressionsOfDeclaration(self, open, [declarations, declarations2]);
      }
    }
  }
  // `resolution-mode` only counts when it's the only attribute.
  if (self.s.props.length !== base + 1) mode = ResolutionMode.None as ResolutionMode;
  const start = self.f.props.length;
  const items: Lasting<Prop[]> = base <= self.s.props.length ? subarray(self.s.props.room, base, self.s.props.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.props.length < self.f.props.capacity()) {
          self.f.props.push(only);
          if (self.s.props.length > 0) self.s.props.pop();
          break done2;
        }
      }
      self.f.props.add(items);
      self.s.props.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start < self.f.props.length ? propAsNode(self.f.props.room[start], start, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start, len, (file, index) =>
        index < file.props.length ? propAsNode(file.props.room[index], index, file) : null,
      );
  }
  const props = Span.new<PropId>(start, len);
  const object = self.finishExpr({ kind: ExprKindTag.Object, value: props }, open);
  self.f.importAttributes.push([keyword, object]);
  return mode;
}

/**
 * The tail of `parseImportAttributes`, and of the braces around the attributes in
 * `parseImportType`, when the token isn't the `}` that closes the `{` at `open`.
 */
export function unclosedImportAttributes<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  open: u32,
): void {
  "use cold";
  if (!recovers(self)) {
    fail(self);
    return;
  }
  expected(self, TokenT.CloseBrace);
  relateToOpenBrace(self.f.diagnostics.all(), open);
}

/**
 * Clears the top level's await context and returns the context to restore. TypeScript restores
 * `statementHasAwaitIdentifier` after the names an import declares, after `import a = b` and after `export as
 * namespace a`, so `reparseTopLevelAwait` never reparses a statement for an `await` in them, only together with
 * another statement.
 */
function clearTopLevelAwaitContext<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): u32 {
  "use inline";
  const saved = self.context;
  if ((saved & TOP_LEVEL) !== 0 && !self.isEcmascript && firstParseIsOff(self)) self.context = (saved & ~AWAIT) >>> 0;
  return saved;
}

/** `parseIdentifier`. Returns the name and the node's position, without calling `noteIdentifier`. */
export function identifierOfDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
): [SemaAtom, u32] {
  if (!isIdentifier(self)) return missingName(self);
  const { atom: name, start: name2 } = self.lx;
  nextAfterName(self);
  return [name, name2];
}

/** `canParseModuleExportName` */
function canParseModuleExportName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  return tIsIdentifierOrKeyword(self.lx.token) || self.lx.token === TokenT.String;
}

/** `parseModuleExportName` */
function moduleExportName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExportName {
  if (!canParseModuleExportName(self)) {
    const [text, pos]: [SemaAtom, u32] = missingName(self);
    return new ExportName(text, pos, TokenT.Identifier);
  }
  const name = new ExportName(self.lx.atom, self.lx.start, self.lx.token);
  nextAfterName(self);
  return name;
}

/** `parseImportOrExportSpecifier`, except for the error about the name. */
export function importOrExportSpecifier<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Specifier {
  const start = self.lx.start;
  let isTypeOnly: boolean = false;
  let propertyName: ExportName | null = null;
  let canParseAs: boolean = true;
  let propertyNameEnd: u32 = 0;
  let name = moduleExportName(self);
  if (name.token === TokenT.Type || ((name.token as TokenT) === TokenT.TypeOf && isFlow(self))) {
    // "If the first token of an import specifier is 'type', there are a lot of
    // possibilities"
    if (self.lx.token === TokenT.As) {
      const firstAs = moduleExportName(self);
      if ((self.lx.token as TokenT) === TokenT.As) {
        const secondAs = moduleExportName(self);
        canParseAs = false;
        if (canParseModuleExportName(self)) {
          // "{ type as as something }"
          isTypeOnly = true;
          propertyName = firstAs;
          name = moduleExportName(self);
        } else {
          // "{ type as as }"
          propertyName = name;
          name = secondAs;
        }
      } else if (canParseModuleExportName(self)) {
        // "{ type as something }"
        propertyName = name;
        canParseAs = false;
        name = moduleExportName(self);
      } else {
        // "{ type as }"
        isTypeOnly = true;
        name = firstAs;
      }
    } else if (canParseModuleExportName(self)) {
      // "{ type something ...? }"
      isTypeOnly = true;
      name = moduleExportName(self);
    }
  }
  if (canParseAs && self.lx.token === TokenT.As) {
    propertyName = name;
    propertyNameEnd = self.lx.fullStart;
    next(self);
    name = moduleExportName(self);
  }
  return new Specifier(start, isTypeOnly, propertyName, propertyNameEnd, name, /* end */ self.lx.fullStart);
}

/**
 * The tails of `parseImportOrExportSpecifier` and `parseImportSpecifier`, for a name that
 * isn't a plain identifier. `imported`: the name in the other module.
 */
export function unusualNameOfImportSpecifier<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  specifier: Pinned<Specifier>,
  imported: Ref<ExportName>,
): void {
  "use cold";
  const name = specifier.name;
  // "disallowKeywords && ast.IsKeyword(p.token) && !p.isIdentifier()"
  const token = name.token;
  let isIdentifier: boolean;
  matched: {
    switch (token) {
      case TokenT.String:
        isIdentifier = false;
        break matched;
      case TokenT.Yield:
        if (!self.isEcmascript) {
          isIdentifier = !hasContext(self, YIELD);
          break matched;
        }
        break;
      case TokenT.Await:
        if (!self.isEcmascript) {
          isIdentifier = !hasContext(self, AWAIT);
          break matched;
        }
        break;
    }
    isIdentifier = !tIsReservedWord(token);
  }
  if (!isIdentifier) errorAndContinue(self, 1003, [name.pos, specifier.end]);
  // See `ImportSpec.isNameMissing`.
  if (name.token === TokenT.String && specifier.propertyName === null) imported.value = imported.value.withText(empty);
}

/**
 * For an export specifier whose local name isn't a plain identifier. If that's an error when
 * no `from` follows the specifiers, pushes the error's range on `s.ids`.
 */
function unusualLocalOfExportSpecifier<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  specifier: Pinned<Specifier>,
): void {
  "use cold";
  const local = specifier.propertyName ?? specifier.name;
  if (self.options.dialect.oxc && atomIsKeywordIdentifier(local.text)) self.f.keywordIdentifierPositions.push(local.pos);
  // The local name is an identifier reference.
  // `checkModuleExportName(node.PropertyName(), hasModuleSpecifier)`
  const likeAcornOrBabel = parsesLikeAcornOrBabel(self);
  const isReported = likeAcornOrBabel
    ? local.token === TokenT.String || tIsReservedWord(local.token)
    : local.token === TokenT.String && specifier.propertyName !== null;
  if (isReported) self.s.ids.pushAll(local.pos, specifier.propertyNameEnd);
}

/** Pops the ranges `unusualLocalOfExportSpecifier` pushed since `base` and reports them. */
function reportLocalsOfExport<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  base: usize,
  hasModuleSpecifier: boolean,
): void {
  "use cold";
  if (!hasModuleSpecifier && parsesLikeAcornOrBabel(self)) {
    reject(self, Rejection.Reported);
  } else if (!hasModuleSpecifier) {
    const end = self.s.ids.length;
    for (let index = base; index < end; index += 2) {
      const start = index < self.s.ids.length ? self.s.ids.room[index] : null;
      const at = index + 1;
      const end2 = at < self.s.ids.length ? self.s.ids.room[at] : null;
      if (start !== null && end2 !== null) flagEarlyError(self, 1003, [start, end2], []);
    }
  }
  self.s.ids.truncate(base);
}

/** `parseImportDeclarationOrImportEqualsDeclaration` */
export function importDeclarationOrImportEquals<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  next(self);
  const saved = clearTopLevelAwaitContext(self);
  const clauseStart = self.lx.start;
  let identifier: [SemaAtom, u32, TokenT] | null = null;
  if (isIdentifier(self) || (self.lx.token === TokenT.TypeOf && isFlow(self))) {
    identifier = [self.lx.atom, self.lx.start, self.lx.token];
    nextAfterName(self);
  }
  let typeOnly: boolean = false;
  let isDeferred: boolean = false;
  const t = identifier;
  if (t !== null && (t[2] === TokenT.Type || t[2] === TokenT.TypeOf)) {
    const keywordPos = t[1];
    const holds =
      self.lx.token !== TokenT.From ||
      (isIdentifier(self) && holdsFor(peek(self), peek2 => peek2 === TokenT.From || peek2 === TokenT.Equals));
    const isModifier =
      holds && (isIdentifier(self) || holdsFor(self.lx.token, token => token === TokenT.Asterisk || token === TokenT.OpenBrace));
    if (isModifier) {
      unfinishName(self, keywordPos);
      typeOnly = true;
      identifier = null;
      if (isIdentifier(self)) {
        identifier = [self.lx.atom, self.lx.start, self.lx.token];
        nextAfterName(self);
      }
    }
  } else {
    // Without a `=`, oxc keeps parsing the import clause and then reports the missing `from`.
    const t = identifier;
    if (t !== null) {
      const [name, keywordPos, token] = t;
      if (token === TokenT.Defer || ((self.options.dialect.babel || self.options.dialect.oxc) && isText(self.lx.textOf(name), "source"))) {
        // Babel and oxc also have a `source` phase. It's stored like `defer`, and the text distinguishes them.
        const token2 = self.lx.token;
        const x =
          token2 === TokenT.From
            ? peek(self) !== TokenT.String
            : holdsFor(token2 as TokenT, t => !(t === TokenT.Comma || t === TokenT.Equals));
        isDeferred = x;
        if (isDeferred) {
          // `source` only allows `import source x from "a"`.
          if (token !== TokenT.Defer && !isIdentifier(self)) report(self);
          unfinishName(self, keywordPos);
          identifier = null;
          if (isIdentifier(self)) {
            identifier = [self.lx.atom, self.lx.start, self.lx.token];
            nextAfterName(self);
          }
        }
      }
    }
  }
  if (identifier !== null) {
    const [name, namePos] = identifier;
    if (!isDeferred) {
      const token = self.lx.token;
      if (!(token === TokenT.Comma || token === TokenT.From) && (self.lx.token === TokenT.Equals || !self.options.dialect.oxc)) {
        const statement = importEquals(self, start, base, flags, [name, namePos], typeOnly);
        self.context = saved;
        return statement;
      }
    }
  }
  // The checker reports modifiers here.
  const modifiers = takeModifiers(self, base);
  // `parseImportClause`
  let default_: SemaAtom = ATOM_NONE;
  let defaultPos: u32 = 0;
  if (identifier !== null) {
    const [name, pos] = identifier;
    default_ = name;
    defaultPos = pos;
  }
  let namespace: SemaAtom = ATOM_NONE;
  let namespacePos: u32 = 0;
  let namespaceStart: u32 = 0;
  const specs = self.s.importSpecs.length;
  let hasNamedImports: boolean = false;
  const declaration = self.f.imports.length;
  const hasClause = identifier !== null || holdsFor(self.lx.token, token => token === TokenT.Asterisk || token === TokenT.OpenBrace);
  if (hasClause && (identifier === null || eat(self, TokenT.Comma))) {
    if (typeOnly && identifier !== null && self.isTypescriptForOxc) typeOnlyImportOfBoth(self.f.diagnostics, self.lx.src, defaultPos);
    if (self.lx.token === TokenT.Asterisk) {
      // `parseNamespaceImport`
      namespaceStart = self.lx.start;
      next(self);
      expect(self, TokenT.As);
      const [lhs, lhs2]: [SemaAtom, u32] = identifierOfDeclaration(self);
      namespace = lhs;
      namespacePos = lhs2;
      // ESTree's `ImportNamespaceSpecifier`.
      finishName(self, namespaceStart, self.lx.fullStart);
    } else {
      hasNamedImports = true;
      const hasList = expect(self, TokenT.OpenBrace);
      const lists = enterList(self, ListKind.ImportOrExportSpecifiers);
      while (hasList && isInList(self, TokenT.CloseBrace) && isAtElement(self, ListKind.ImportOrExportSpecifiers)) {
        const element = self.lx.fullStart;
        const specifier = pinned(importOrExportSpecifier(self));
        const name = specifier.name;
        let imported: ExportName = specifier.propertyName ?? name;
        if (name.token !== TokenT.Identifier) {
          const ref = new Ref<ExportName>(imported);
          unusualNameOfImportSpecifier(self, specifier, ref);
          imported = ref.value;
        }
        if (specifier.isTypeOnly) {
          jsError(self, [specifier.start, specifier.end], 8006, letters("import...type"));
          if (typeOnly && self.isTypescriptForOxc) {
            const errors = self.f.diagnostics;
            duplicateTypeModifier(errors, specifier.start, ParserOxcSpecifier.Import);
          }
        }
        self.s.importSpecs.push(
          new ImportSpec(
            specifier.start,
            imported.text,
            /* local */ name.text,
            name.pos,
            specifier.isTypeOnly,
            imported.pos,
            specifier.end,
            /* import_ */ declaration,
          ),
        );
        if (!eat(self, TokenT.Comma) && !continuesWithoutComma(self, ListKind.ImportOrExportSpecifiers, element)) break;
      }
      leaveList(self, lists);
      if (hasList) expect(self, TokenT.CloseBrace);
    }
  }
  self.context = saved;
  // `tryParseImportClause`: without a clause there's nothing for the modifier to apply to.
  if (isDeferred && !hasClause) {
    if (parsesLikeAcornOrBabel(self)) report(self);
    else isDeferred = false;
  }
  const clauseEnd = hasClause ? self.lx.fullStart : clauseStart;
  if (hasClause) expect(self, TokenT.From);
  const kind = hasClause ? SpecifierKind.Import : SpecifierKind.SideEffect;
  const attributesBase = self.f.importAttributes.length;
  const [spec, mode]: [SemaAtom, ResolutionMode] = moduleSpecifier(self, kind, false, typeOnly);
  const attributes = attributesSince(self, attributesBase);
  semicolon(self);
  const end = self.s.importSpecs.length;
  for (let index = specs; index < end; index++) {
    const importSpec = self.s.importSpecs.room[index];
    const local = importSpec.local;
    noteIdentifier(self, local, importSpec.pos);
    declare(self, local, Declares.Import);
  }
  if (atomIsSome(default_)) {
    noteIdentifier(self, default_, defaultPos);
    declare(self, default_, Declares.Import);
  }
  if (atomIsSome(namespace)) {
    noteIdentifier(self, namespace, namespacePos);
    declare(self, namespace, Declares.Import);
  }
  const start2 = self.f.importSpecs.length;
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
    const first = start2 < self.f.importSpecs.length ? importSpecAsNode(self.f.importSpecs.room[start2], start2, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start2, len, (file, index) =>
        index < file.importSpecs.length ? importSpecAsNode(file.importSpecs.room[index], index, file) : null,
      );
  }
  const named = Span.new<ImportSpecId>(start2, len);
  const declaration2 = fileInAddImport(
    self.f,
    new Import(
      spec,
      default_,
      defaultPos,
      namespace,
      namespacePos,
      clauseStart,
      clauseEnd,
      namespaceStart,
      named,
      hasNamedImports,
      typeOnly,
      isDeferred,
      mode,
      STMT_ID_NONE,
      attributes,
      /* loadedAs */ ATOM_NONE,
    ),
  );
  const statement = addStmt(self, { kind: StmtKindTag.Import, value: declaration2 }, start, modifiers);
  self.f.imports.room[declaration2] = self.f.imports.room[declaration2].withStmt(statement);
  return statement;
}

/** `parseImportEqualsDeclaration`, at the `=`. */
function importEquals<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
  given: [SemaAtom, u32],
  typeOnly: boolean,
): StmtId {
  const [name, namePos] = given;
  expect(self, TokenT.Equals);
  let flags2: Flags = ((flags & (FLAGS_EXPORT | FLAGS_AMBIENT)) | ambient(self)) >>> 0;
  if (typeOnly) flags2 = (flags2 | FLAGS_TYPE_ONLY) >>> 0;
  let expression: ExprId = EXPR_ID_NONE;
  // `parseModuleReference`
  let target: ImportEqualsTarget;
  if (self.lx.token === TokenT.Require && peek(self) === TokenT.OpenParen) {
    // `parseExternalModuleReference`
    const referenceStart = self.lx.start;
    next(self);
    next(self);
    let spec: SemaAtom = ATOM_NONE;
    if ((self.lx.token as TokenT) === TokenT.String) {
      spec = self.lx.atom;
      self.f.specifierUses.push(new SpecifierUse(spec, /* pos */ self.lx.start, SpecifierKind.Require, ResolutionMode.None));
      nextAfterString(self);
    } else {
      expression = expressionAsRequiredModule(self);
    }
    expect(self, TokenT.CloseParen);
    // ESTree's `TSExternalModuleReference`.
    finishName(self, referenceStart, self.lx.fullStart);
    target = { kind: ImportEqualsTargetKind.Require, value: spec };
  } else {
    // `parseEntityName`
    const names = self.s.names.length;
    const first = identifierOfDeclaration(self);
    noteIdentifier(self, first[0], first[1]);
    self.s.names.push(first);
    while (eat(self, TokenT.Dot)) {
      const part = rightSideOfDotInModuleReference(self);
      if (part === null) break;
      self.s.names.push(part);
    }
    const entityParts: Lasting<[SemaAtom, u32][]> =
      names <= self.s.names.length ? subarray(self.s.names.room, names, self.s.names.length) : [];
    const start = self.f.names.length;
    for (const [text, packedPos] of entityParts) self.f.names.push(new Name(text, packedPos));
    const all = self.f.names.all();
    const from = start + 1;
    for (let i = from; i < all.length; i++) all[i] = all[i].withPackedPos((all[i].packedPos | NAME_QUALIFIED) >>> 0);
    const entity = Span.new<NameId>(start, self.f.names.length - start);
    self.s.names.truncate(names);
    target = { kind: ImportEqualsTargetKind.Entity, value: entity };
  }
  semicolon(self);
  if (typeOnly && target.kind === ImportEqualsTargetKind.Entity && self.isTypescriptForOxc) {
    const statement = start.pos;
    const statement2 = self.lx.fullStart;
    typeOnlyImportAlias(self.f.diagnostics, [statement, statement2]);
  }
  noteIdentifier(self, name, namePos);
  declare(self, name, Declares.Import);
  const declaration = fileInAddImportEquals(self.f, new ImportEquals(name, namePos, target, expression, flags2, STMT_ID_NONE));
  const modifiers = takeModifiers(self, base);
  const statement = addStmt(self, { kind: StmtKindTag.ImportEquals, value: declaration }, start, modifiers);
  self.f.importEquals.room[declaration] = self.f.importEquals.room[declaration].withStmt(statement);
  return statement;
}

/**
 * `parseModuleSpecifier` in `parseExternalModuleReference`, at a token that isn't a string.
 * Returns `NONE` if the expression is missing.
 */
function expressionAsRequiredModule<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  "use cold";
  if (parsesLikeAcornOrBabel(self)) {
    reject(self, Rejection.Reported);
    return EXPR_ID_NONE;
  }
  const at = self.lx.start;
  const expression = self.expression();
  if (hasFailed(self)) return EXPR_ID_NONE;
  if (stringLiteralExpected(self, expression, at)) return expression;
  // A missing expression gets no node.
  if (self.f.exprs.length === expression + 1) popExpr(self);
  return EXPR_ID_NONE;
}

/**
 * `parseRightSideOfDot` in `parseModuleReference`'s `parseEntityName`, where a reserved word
 * isn't a name. Returns `null` at a `<`, where `parseEntityName` stops.
 */
function rightSideOfDotInModuleReference<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
): [SemaAtom, u32] | null {
  if (!isIdentifier(self) || self.lx.newlineBefore) return rightSideOfDotInModuleReferenceSlow(self);
  const { atom: name, start: name2 } = self.lx;
  noteIdentifier(self, name, name2);
  nextAfterName(self);
  return [name, name2];
}

function rightSideOfDotInModuleReferenceSlow<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
): [SemaAtom, u32] | null {
  "use cold";
  const token = self.lx.token;
  // "The entity is part of a JSDoc-style generic."
  if (token === TokenT.LessThan) {
    failUnlessRecovering(self);
    return null;
  }
  // A name on the next line starts the next statement if another word follows it on that line.
  const isNextStatement = self.lx.newlineBefore && tIsIdentifierOrKeyword(token) && self.isFollowedByWordOnSameLine();
  if ((token as TokenT) === TokenT.PrivateIdentifier && !isNextStatement) next(self);
  if ((token as TokenT) === TokenT.PrivateIdentifier || isNextStatement) {
    const at = self.lx.fullStart;
    error(self, 1003, [at, DIAGNOSTIC_NO_LENGTH], []);
    return [empty, at];
  }
  const name = identifierOfDeclaration(self);
  noteIdentifier(self, name[0], name[1]);
  return name;
}

/** `parseExportDeclaration`, after `export`. */
export function exportDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
): StmtId {
  // The checker reports modifiers here. In Flow: `declare`
  const modifiers = takeModifiers(self, base);
  const typeOnly = eat(self, TokenT.Type);
  if (self.lx.token === TokenT.Asterisk) {
    const starPos = self.lx.start;
    next(self);
    let alias: SemaAtom = ATOM_NONE;
    let aliasPos: u32 = self.lx.start;
    if (eat(self, TokenT.As)) {
      const name = moduleExportName(self);
      alias = name.text;
      aliasPos = name.pos;
      // Babel's `ExportNamespaceSpecifier`. typescript-estree has no such node.
      if (self.options.isJavascript) finishName(self, starPos, self.lx.fullStart);
    }
    expect(self, TokenT.From);
    const attributesBase = self.f.importAttributes.length;
    const [spec, mode]: [SemaAtom, ResolutionMode] = moduleSpecifier(self, SpecifierKind.Import, true, typeOnly);
    const attributes = attributesSince(self, attributesBase);
    semicolon(self);
    if (atomIsSome(alias)) noteIdentifier(self, alias, aliasPos);
    const kind: StmtKind = { kind: StmtKindTag.ExportStar, spec, alias, typeOnly, mode, starPos, aliasPos };
    const statement = addStmt(self, kind, start, modifiers);
    if (exprIdIsSome(attributes)) self.f.exportStarAttributes.push([statement, attributes]);
    return statement;
  }
  const declaration = self.f.exports.length;
  const specs = self.s.exportSpecs.length;
  const hasList = expect(self, TokenT.OpenBrace);
  const unusualLocals = self.s.ids.length;
  const lists = enterList(self, ListKind.ImportOrExportSpecifiers);
  while (hasList && isInList(self, TokenT.CloseBrace) && isAtElement(self, ListKind.ImportOrExportSpecifiers)) {
    const element = self.lx.fullStart;
    const specifier = pinned(importOrExportSpecifier(self));
    const local = specifier.propertyName ?? specifier.name;
    if (local.token !== TokenT.Identifier) unusualLocalOfExportSpecifier(self, specifier);
    if (specifier.isTypeOnly) {
      jsError(self, [specifier.start, specifier.end], 8006, letters("export...type"));
      if (typeOnly && self.isTypescriptForOxc) {
        const errors = self.f.diagnostics;
        duplicateTypeModifier(errors, specifier.start, ParserOxcSpecifier.Export);
      }
    }
    self.s.exportSpecs.push(
      new ExportSpec(
        specifier.start,
        local.text,
        /* exported */ specifier.name.text,
        specifier.name.pos,
        specifier.isTypeOnly,
        local.pos,
        specifier.end,
        /* export_ */ declaration,
      ),
    );
    if (!eat(self, TokenT.Comma) && !continuesWithoutComma(self, ListKind.ImportOrExportSpecifiers, element)) break;
  }
  leaveList(self, lists);
  if (hasList) expect(self, TokenT.CloseBrace);
  // "If we don't have a 'from' keyword, see if we have a string literal such that ASI won't
  // take effect."
  const hasModuleSpecifier =
    (self.lx.token as TokenT) === TokenT.From || ((self.lx.token as TokenT) === TokenT.String && !self.lx.newlineBefore);
  if (self.s.ids.length !== unusualLocals) reportLocalsOfExport(self, unusualLocals, hasModuleSpecifier);
  const attributesBase = self.f.importAttributes.length;
  let spec: u32;
  let mode: ResolutionMode;
  if (hasModuleSpecifier) {
    expect(self, TokenT.From);
    const specifier = moduleSpecifier(self, SpecifierKind.Import, true, typeOnly);
    spec = specifier[0];
    mode = specifier[1];
  } else {
    spec = ATOM_NONE;
    mode = ResolutionMode.None;
  }
  const attributes = attributesSince(self, attributesBase);
  semicolon(self);
  const start2 = self.f.exportSpecs.length;
  const items: Lasting<ExportSpec[]> =
    specs <= self.s.exportSpecs.length ? subarray(self.s.exportSpecs.room, specs, self.s.exportSpecs.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.exportSpecs.length < self.f.exportSpecs.capacity()) {
          self.f.exportSpecs.push(only);
          if (self.s.exportSpecs.length > 0) self.s.exportSpecs.pop();
          break done2;
        }
      }
      self.f.exportSpecs.add(items);
      self.s.exportSpecs.truncate(specs);
    }
  }
  if (self.comments2) {
    const first = start2 < self.f.exportSpecs.length ? exportSpecAsNode(self.f.exportSpecs.room[start2], start2, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start2, len, (file, index) =>
        index < file.exportSpecs.length ? exportSpecAsNode(file.exportSpecs.room[index], index, file) : null,
      );
  }
  const items2 = Span.new<ExportSpecId>(start2, len);
  const declaration2 = fileInAddExport(self.f, new Export(spec, hasModuleSpecifier, items2, typeOnly, mode, STMT_ID_NONE, attributes));
  const statement = addStmt(self, { kind: StmtKindTag.ExportNamed, value: declaration2 }, start, modifiers);
  self.f.exports.room[declaration2] = self.f.exports.room[declaration2].withStmt(statement);
  return statement;
}

/** `parseExportAssignment`, at the `default` or the `=` after `export`. */
export function exportAssignment<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
): StmtId {
  const modifiers = takeModifiers(self, base);
  const isExportEquals = self.lx.token === TokenT.Equals;
  next(self);
  // `parseExportAssignment` calls `setAwaitContext(true)`.
  // For oxc, only a top-level `export default` or `export =` is in the await context.
  const saved = self.isEcmascript
    ? enterContext(self, 0, DISALLOW_IN)
    : !(self.isEcmascript as boolean) && self.options.dialect.oxc && !hasContext(self, TOP_LEVEL)
      ? enterContext(self, 0, DISALLOW_IN)
      : enterContext(self, AWAIT, DISALLOW_IN);
  // TypeScript sets the await context even on the first parse, so it applies to names too.
  const inNames = self.namesAreInAwaitContext;
  self.namesAreInAwaitContext ||= !self.options.dialect.oxc;
  const expression = outsideAwaitNames<GENERAL, COMMENTS, ExprId>(self, (p: Parser<GENERAL, COMMENTS>): ExprId => p.assignmentExpression());
  self.namesAreInAwaitContext = inNames;
  self.context = saved;
  semicolon(self);
  let kind: StmtKind;
  if (isExportEquals) {
    self.f.rareSyntax = (self.f.rareSyntax | EXPORT_ASSIGNMENT) >>> 0;
    kind = { kind: StmtKindTag.ExportAssign, value: expression };
  } else {
    kind = { kind: StmtKindTag.ExportDefault, value: expression };
  }
  return addStmt(self, kind, start, modifiers);
}

/** `parseNamespaceExportDeclaration`, at the `as` after `export`. */
export function namespaceExportDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
): StmtId {
  const modifiers = takeModifiers(self, base);
  next(self);
  expect(self, TokenT.Namespace);
  if (self.lx.token === TokenT.Await) self.leaveAwaitToRecovery();
  const saved = clearTopLevelAwaitContext(self);
  const [name]: [SemaAtom, u32] = outsideAwaitNames<GENERAL, COMMENTS, [SemaAtom, u32]>(
    self,
    (p: Parser<GENERAL, COMMENTS>): [SemaAtom, u32] => identifier(p),
  );
  self.context = saved;
  semicolon(self);
  return addStmt(self, { kind: StmtKindTag.ExportAsNamespace, value: name }, start, modifiers);
}
