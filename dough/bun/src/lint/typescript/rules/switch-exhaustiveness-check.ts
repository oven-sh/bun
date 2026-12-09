"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { localeCompare } from "../../../bun-core/string/immutable/icu-collation.ts";
import { trimJsWhitespace, trimUnicodeWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { mergeSortSliceBy } from "../../../collections/index-sort.ts";
import type { Iter, List } from "../../ast/index.ts";
import { Case, type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerReplace } from "../../fix.ts";
import { objectBoolOr, objectRegex, optionsObject } from "../../options.ts";
import type { Regex } from "../../regex/index.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { position } from "../../source.ts";
import { Span } from "../../span.ts";
import { type TokensToken, commentsAfter, tokensAfter } from "../../tokens/index.ts";
import { IdSet } from "../../types/id-set.ts";
import { intersectionConstituents, isIntrinsicUndefinedType, unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { isClosingBraceToken, isOpeningBraceToken } from "../../utils/eslint-utils/token-predicate.ts";
import { requiresQuoting } from "../../utils/ts-utils/misc.ts";
import {
  TYPE_FLAGS_ES_SYMBOL_LIKE,
  TYPE_FLAGS_LITERAL,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_UNDEFINED,
  TYPE_FLAGS_UNIQUE_ES_SYMBOL,
  TYPE_FORMAT_FLAGS_DEFAULT,
  TYPE_FORMAT_FLAGS_USE_FULLY_QUALIFIED_TYPE,
  type TypeFormatFlags,
} from "../../../sema/check/services/vocabulary.ts";
import type { Json } from "../../../sema/json.ts";

/** Require switch-case statements to be exhaustive. */
export class SwitchExhaustivenessCheck implements Value {
  constructor(
    readonly allowDefaultCaseForExhaustiveSwitch: boolean,
    readonly considerDefaultExhaustiveForUnions: boolean,
    /** `null` means `/^no default$/iu`. */
    readonly defaultCaseCommentPattern: Pinned<Regex> | null,
    /**
     * The pattern without the `u` flag, if it's invalid with it. regexp2, which compiles it for tsgolint, accepts
     * identity escapes like Annex B.
     */
    readonly defaultCaseCommentPatternAnnexB: Pinned<Regex> | null,
    readonly requireDefaultForNonUnion: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("switch-exhaustiveness-check", Kind.Suggestion).getHasSuggestions().getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Switch]);
  }

  /** The comment after the last case that marks the default case as intentionally omitted. */
  getCommentDefaultCase(cases: List<Case>, file: File): Span | null {
    const isOxlint = file.language.isOxlint;
    const at = cases.last(Case);
    if (at === null) return null;
    const comments = pinned(commentsAfter(file, at));
    // tsgolint uses the first comment that matches. typescript-eslint only tests the last one.
    let defaultCaseComment: TokensToken | null;
    if (isOxlint) {
      let found: TokensToken | null = null;
      for (let next = comments.next(); next !== null; next = comments.next()) {
        if (this.isDefaultCaseComment(next, isOxlint)) {
          found = next;
          break;
        }
      }
      defaultCaseComment = found;
    } else {
      const nextBack = comments.nextBack();
      defaultCaseComment = nextBack !== null && this.isDefaultCaseComment(nextBack, isOxlint) ? nextBack : null;
    }
    if (defaultCaseComment === null) return null;
    return defaultCaseComment.span();
  }

  isDefaultCaseComment(comment: TokensToken, isOxlint: boolean): boolean {
    const text = comment.commentValue();
    // tsgolint trims what Go's `strings.TrimSpace` trims.
    const value = isOxlint ? trimUnicodeWhitespace(text) : trimJsWhitespace(text);
    const pattern = this.defaultCaseCommentPattern;
    const commentRegExp = pattern === null && isOxlint ? this.defaultCaseCommentPatternAnnexB : pattern;
    if (commentRegExp !== null) return commentRegExp.test(value);
    return eqIgnoreAsciiCase(value, letters("no default"));
  }

  check(node: Stmt, cx: Pinned<Cx<SwitchExhaustivenessCheck>>): void {
    const kind = node.kind();
    if (kind.kind !== StmtKindTag.Switch) return;
    const { expr: discriminant, cases } = kind;
    const defaultClause = cases.find(Case, case2 => case2.isDefault());
    if (defaultClause !== null && this.considerDefaultExhaustiveForUnions && this.allowDefaultCaseForExhaustiveSwitch) return;
    const discriminantType = getConstrainedTypeAtLocation(discriminant);
    if (discriminantType.isUnresolved()) return;
    const iterator: Pinned<Iter<Case>> = cases.iter();
    const caseTypes = pinned(IdSet.new<Type>());
    // The "missing", "optional" and "undefined" types are different types that all have `TypeFlags.UNDEFINED`.
    let hasUndefinedCase: boolean = false;
    for (let next: Case | null = iterator.next(Case); next !== null; next = iterator.next(Case)) {
      const node = next.test();
      if (node === null) continue;
      const caseType = getConstrainedTypeAtLocation(node);
      const more = isIntrinsicUndefinedType(caseType);
      hasUndefinedCase ||= more;
      caseTypes.insert(caseType);
    }
    const missingLiteralBranchTypes = pinned(new Vec<Type>(96));
    const iterator2 = pinned(unionConstituents(discriminantType).intoIter());
    for (let unionPart = iterator2.next(); unionPart !== null; unionPart = iterator2.next()) {
      const iterator = pinned(intersectionConstituents(unionPart).intoIter());
      for (let intersectionPart = iterator.next(); intersectionPart !== null; intersectionPart = iterator.next()) {
        if (
          caseTypes.contains(intersectionPart) ||
          !isTypeLiteralLikeType(intersectionPart) ||
          (hasUndefinedCase && isIntrinsicUndefinedType(intersectionPart))
        )
          continue;
        missingLiteralBranchTypes.push(intersectionPart);
      }
    }
    if (missingLiteralBranchTypes.length === 0 && this.allowDefaultCaseForExhaustiveSwitch && !this.requireDefaultForNonUnion) return;
    const defaultCase = defaultClause !== null ? defaultClause.span() : this.getCommentDefaultCase(cases, cx.base.file);
    // tsgolint's node is the parenthesized expression.
    const isOxlint = cx.base.file.language.isOxlint;
    // `checkSwitchExhaustive`
    if (missingLiteralBranchTypes.length !== 0 && !(this.considerDefaultExhaustiveForUnions && defaultCase !== null)) {
      const all = missingLiteralBranchTypes.all();
      const missing = mappedList<Type, [Type, Pinned<Buf>]>(all, item => [item, typeToString(item, isOxlint)]);
      // tsgolint keeps the union's order.
      if (!isOxlint) mergeSortSliceBy<[Type, Pinned<Buf>]>(missing.all(), (a, b) => localeCompare(a[1].bytes(), b[1].bytes()));
      const missingBranches = pinned(new Buf());
      const types = missing.all();
      for (let i = 0; i < types.length; i++) {
        const [missingType, printed] = types[i];
        if (i > 0) missingBranches.addShort(0x207c20n, 3);
        if (missingType.hasFlags(TYPE_FLAGS_ES_SYMBOL_LIKE)) {
          missingBranches.addShort(0x20666f65707974n, 7);
          const symbol = missingType.getSymbol();
          if (symbol !== null) missingBranches.add(symbol.escapedName());
          else missingBranches.addText("undefined");
        } else {
          missingBranches.add(printed.bytes());
        }
      }
      const gone = pinned(
        pinned(
          (isOxlint
            ? pinned(cx.report(discriminant.outerSpan(), SWITCH_IS_NOT_EXHAUSTIVE))
            : pinned(cx.report(discriminant, SWITCH_IS_NOT_EXHAUSTIVE))
          ).data("missingBranches", missingBranches),
        ).suggest(ADD_MISSING_CASES, fixer => {
          const discriminantTypeSymbol = discriminantType.getSymbol();
          const symbolName = discriminantTypeSymbol !== null ? discriminantTypeSymbol.escapedName() : null;
          const types = missing.all();
          const missingCases = pinned(new Vec<Pinned<Buf>>());
          missingCases.reserve(types.length);
          for (const [missingType, printed] of types) missingCases.push(missingCase(missingType, printed.bytes(), symbolName));
          return fixSwitch(fixer, node, missingCases.all(), defaultCase);
        }),
      );
      gone.drop();
    }
    // `checkSwitchUnnecessaryDefaultCase`
    if (
      !this.allowDefaultCaseForExhaustiveSwitch &&
      missingLiteralBranchTypes.length === 0 &&
      defaultCase !== null &&
      !doesTypeContainNonLiteralType(discriminantType)
    ) {
      cx.report(defaultCase, DANGEROUS_DEFAULT_CASE).drop();
    }
    // `checkSwitchNoUnionDefaultCase`
    if (this.requireDefaultForNonUnion && defaultCase === null && doesTypeContainNonLiteralType(discriminantType)) {
      const gone = pinned(
        pinned(
          (isOxlint
            ? pinned(cx.report(discriminant.outerSpan(), SWITCH_IS_NOT_EXHAUSTIVE))
            : pinned(cx.report(discriminant, SWITCH_IS_NOT_EXHAUSTIVE))
          ).data("missingBranches", "default"),
        ).suggest(ADD_MISSING_CASES, fixer => {
          const default_ = pinned(Buf.ofText("default: { throw new Error('default case') }"));
          return fixSwitch(fixer, node, [default_], defaultCase);
        }),
      );
      gone.drop();
    }
  }

  static new(options: Lasting<Json[]>): SwitchExhaustivenessCheck {
    const options2 = optionsObject(options, 0);
    const defaultCaseCommentPattern = objectRegex(options2, "defaultCaseCommentPattern", "u");
    const defaultCaseCommentPatternAnnexB =
      defaultCaseCommentPattern !== null ? null : objectRegex(options2, "defaultCaseCommentPattern", "");
    return new SwitchExhaustivenessCheck(
      /* allowDefaultCaseForExhaustiveSwitch */ objectBoolOr(options2, "allowDefaultCaseForExhaustiveSwitch", true),
      /* considerDefaultExhaustiveForUnions */ objectBoolOr(options2, "considerDefaultExhaustiveForUnions", false),
      defaultCaseCommentPattern,
      defaultCaseCommentPatternAnnexB,
      /* requireDefaultForNonUnion */ objectBoolOr(options2, "requireDefaultForNonUnion", false),
    );
  }

  onStmt(node: Stmt, cx: Pinned<Cx<SwitchExhaustivenessCheck>>): void {
    this.check(node, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const ADD_MISSING_CASES: Message = Message.new("addMissingCases", "Add branches for missing cases.");

const DANGEROUS_DEFAULT_CASE: Message = Message.new(
  "dangerousDefaultCase",
  "The switch statement is exhaustive, so the default case is unnecessary.",
);

const SWITCH_IS_NOT_EXHAUSTIVE: Message = Message.new(
  "switchIsNotExhaustive",
  "Switch is not exhaustive. Cases not matched: {{missingBranches}}",
);

function typeToString(ty: Type, isOxlint: boolean): Buf {
  let flags: TypeFormatFlags = TYPE_FORMAT_FLAGS_DEFAULT;
  // tsgolint prints with `typeToString`'s default flags.
  if (!isOxlint) flags = (flags | TYPE_FORMAT_FLAGS_USE_FULLY_QUALIFIED_TYPE) >>> 0;
  return ty.toTextWith(null, flags);
}

function isTypeLiteralLikeType(ty: Type): boolean {
  "use inline";
  return ty.hasFlags(TYPE_FLAGS_LITERAL | TYPE_FLAGS_UNDEFINED | TYPE_FLAGS_NULL | TYPE_FLAGS_UNIQUE_ES_SYMBOL);
}

/**
 * `"foo" | "bar"` has only literal types. `"foo" | number` and `"foo" | (string & { bar: 1 })` have others, so a
 * default case is never superfluous for them.
 */
function doesTypeContainNonLiteralType(ty: Type): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let ty = iterator.next(); ty !== null; ty = iterator.next()) {
    const iterator2 = pinned(intersectionConstituents(ty).iter());
    let holds: boolean = true;
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      if (isTypeLiteralLikeType(next)) {
        holds = false;
        break;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** `case ..: { throw .. }` for the type, whose printed form is `printed`. */
function missingCase(missingBranchType: Type, printed: Bytes, symbolName: Bytes | null): Buf {
  const missingBranchTypeSymbol = missingBranchType.getSymbol();
  const missingBranchName = missingBranchTypeSymbol !== null ? missingBranchTypeSymbol.escapedName() : null;
  let caseTest: Pinned<Buf> = missingBranchType.hasFlags(TYPE_FLAGS_ES_SYMBOL_LIKE)
    ? Buf.of(missingBranchName ?? NOTHING)
    : Buf.of(printed);
  if (symbolName !== null && symbolName.length !== 0 && missingBranchName !== null && requiresQuoting(missingBranchName)) {
    caseTest = Buf.of(symbolName);
    caseTest.addShort(0x275bn, 2);
    for (const byte of missingBranchName) {
      switch (byte) {
        case ch("'"):
          caseTest.addShort(0x275cn, 2);
          break;
        case 10:
          caseTest.addShort(0x6e5cn, 2);
          break;
        case 13:
          caseTest.addShort(0x725cn, 2);
          break;
        default:
          caseTest.push(byte);
      }
    }
    caseTest.addShort(0x5d27n, 2);
  }
  const code = pinned(Buf.ofText("case "));
  code.add(caseTest.bytes());
  code.addText(": { throw new Error('Not implemented yet: ");
  for (const byte of caseTest.bytes()) {
    if (byte === 92 || byte === 39) code.push(ch("\\"));
    code.push(byte);
  }
  code.addText(" case') }");
  return code.moved();
}

/** `default_case` is the range of the `default` clause, or of the comment that replaces one. */
function fixSwitch(fixer: File, node: Stmt, missingCases: Lasting<Pinned<Buf>[]>, defaultCase: Span | null): Pinned<Fix> | null {
  const kind = node.kind();
  if (kind.kind !== StmtKindTag.Switch) return null;
  const discriminant = kind.expr;
  const lastCase = kind.cases.last(Case);
  // Without cases, use the statement's indentation and leave the formatting to the user.
  const indentedAs = lastCase !== null ? lastCase.span().start : node.span().start;
  const caseIndent = pinned(Buf.filled(position(fixer, indentedAs).column, ch(" ")));
  const code = pinned(new Buf());
  if (lastCase !== null) {
    if (defaultCase !== null) {
      for (const missingCase2 of missingCases) {
        code.add(missingCase2.bytes());
        code.push(10);
        code.add(caseIndent.bytes());
      }
      return fixerInsertBefore<Span, Pinned<Buf>>(fixer, defaultCase, code);
    }
    for (const missingCase2 of missingCases) {
      code.push(10);
      code.add(caseIndent.bytes());
      code.add(missingCase2.bytes());
    }
    return fixerInsertAfter<Case, Pinned<Buf>>(fixer, lastCase, code);
  }
  const iterator = pinned(tokensAfter(fixer, discriminant));
  let openingBrace: TokensToken | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isOpeningBraceToken(next)) {
      openingBrace = next;
      break;
    }
  }
  if (openingBrace === null) return null;
  const iterator2 = pinned(tokensAfter(fixer, discriminant));
  let token: TokensToken | null = null;
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    if (isClosingBraceToken(next)) {
      token = next;
      break;
    }
  }
  if (token === null) return null;
  code.push(ch("{"));
  for (const missingCase2 of missingCases) {
    code.push(10);
    code.add(caseIndent.bytes());
    code.add(missingCase2.bytes());
  }
  code.push(10);
  code.add(caseIndent.bytes());
  code.push(ch("}"));
  return fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(openingBrace.raw.start, token.raw.end), code);
}
