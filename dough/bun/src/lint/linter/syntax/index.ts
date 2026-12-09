"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { contains, indexOfAny, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { stringDefault } from "../../../common/answers.ts";
import { body, hasRareSyntax, isInJsdoc, slice } from "../../ast/index.ts";
import { Stmt as StmtStmt, StmtTag } from "../../ast/stmt.ts";
import { Severity } from "../../context.ts";
import { Parser, SourceType } from "../../language.ts";
import { Details, LintMessage, NotNumbers, type Suggestion, type Suppression } from "../message.ts";
import { babelRejection, firstError as syntaxEspreeFirstError, typescriptInJavascript } from "./espree.ts";
import { invalidParserOptions } from "./espree/editions.ts";
import { countOfRedeclarations, errors as oxcErrors, translateTypescriptError } from "./oxc.ts";
import { firstError as syntaxTypescriptEstreeFirstError } from "./typescript-estree.ts";
import type { File } from "../../runner.ts";
import { position } from "../../source.ts";
import { Span } from "../../span.ts";
import { comments, skipTrivia, tokenLen } from "../../tokens/index.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref2 } from "../../../model/alloc/borrow.ts";
import { DIAGNOSTIC_NO_LENGTH, type Diagnostic, DiagnosticKind, ODD_DECLARATION, StmtKindTag, type VarDecl } from "../../../sema/hir.ts";
import { format, message as semaMessagesMessage } from "../../../sema/messages.ts";

/** Why a parser throws, and where. */
export class SyntaxError implements Value {
  constructor(
    public at: u32,
    /**
     * The end of oxc's label, encoded like [`Diagnostic.end`]: 0 is the end of the token at `at`. ESLint's parsers
     * only report a start position.
     */
    public end: u32,
    readonly message: Inline<Pinned<Buf>>,
    readonly oxcDetails: Inline<Pinned<OxcDetails>>,
  ) {}

  moved(): SyntaxError {
    return new SyntaxError(this.at, this.end, this.message.moved(), this.oxcDetails.moved());
  }

  become(this: Pinned<SyntaxError>, other: SyntaxError): void {
    this.at = other.at;
    this.end = other.end;
    this.message.become(other.message);
    this.oxcDetails.become(other.oxcDetails);
  }

  /** An oxc error whose first label is at `label`. */
  static oxcError(label: Span, message: string): SyntaxError {
    return SyntaxError.oxcErrorWith(label, bytesNear(message));
  }

  /** An oxc error whose first label is at `label`. */
  static oxcErrorBytes(label: Span, message: Bytes): SyntaxError {
    return SyntaxError.oxcErrorWith(label, message);
  }

  /** An oxc error whose first label is at `label`. */
  static oxcErrorBuf(label: Span, message: Pinned<Buf>): SyntaxError {
    return SyntaxError.oxcErrorWith(label, message.bytes());
  }

  /** Out of line so that the hundred or so call sites share one body. */
  static oxcErrorWith(label: Span, message: Bytes): SyntaxError {
    "use cold";
    const x = label.end === label.start;
    return new SyntaxError(/* at */ label.start, x ? DIAGNOSTIC_NO_LENGTH : label.end, Buf.of(message), OxcDetails.default());
  }

  /**
   * "Expected `;` but found `Identifier`". `wanted` includes its backticks. `found` is oxc's name for the token at
   * `label`.
   */
  static expected(label: Span, wanted: string, found: Bytes): SyntaxError {
    "use cold";
    const all = pinned(new Buf());
    const bytess: Lasting<Bytes[]> = [letters("Expected "), bytesNear(wanted), letters(" but found `"), found, letters("`")];
    for (const item of bytess) all.add(item);
    return SyntaxError.oxcErrorWith(label, all.bytes()).labelText_3([wanted, " expected"].join(""));
  }

  /** oxc parsed the code ending at `after` as a statement and gives up at whatever follows on the same line. */
  static semicolonAfter(after: u32): SyntaxError {
    "use cold";
    const message = "Expected a semicolon or an implicit semicolon after a statement, but found none";
    return SyntaxError.oxcError(Span.empty(after), message).help_2("Try inserting a semicolon here").stage(Stage.Fatal);
  }

  /** `name` is declared at `first` and again at `again`. */
  static redeclared(what: string, name: Bytes, first: Span, again: Span): SyntaxError {
    "use cold";
    return SyntaxError.oxcError(first, `${what} \`${asUtf8(name)}\` has already been declared`)
      .labelText_3(`\`${asUtf8(name)}\` has already been declared here`)
      .andString(again, "It can not be redeclared here");
  }

  /** `TS(code)` */
  code(this: Pinned<SyntaxError>, code: u16): SyntaxError {
    "use inline";
    this.oxcDetails.code = code;
    return this.moved();
  }

  /** Sets the first label's text. */
  labelText(this: Pinned<SyntaxError>, text: Cow<string, string>): SyntaxError {
    "use inline";
    this.oxcDetails.firstLabel = text;
    return this.moved();
  }

  /** Sets the first label's text. */
  labelText_2(this: Pinned<SyntaxError>, text: string): SyntaxError {
    "use inline";
    this.oxcDetails.firstLabel = { kind: CowKind.Borrowed, value: text } as Cow<string, string>;
    return this.moved();
  }

  /** Sets the first label's text. */
  labelText_3(this: Pinned<SyntaxError>, text: string): SyntaxError {
    "use inline";
    this.oxcDetails.firstLabel = { kind: CowKind.Owned, value: text } as Cow<string, string>;
    return this.moved();
  }

  /** Adds another label. */
  and(this: Pinned<SyntaxError>, label: Span, text: Cow<string, string>): SyntaxError {
    "use inline";
    this.oxcDetails.labels.push([label, text]);
    return this.moved();
  }

  /** Adds another label. */
  andString(this: Pinned<SyntaxError>, label: Span, text: string): SyntaxError {
    "use inline";
    this.oxcDetails.labels.push([label, { kind: CowKind.Borrowed, value: text }]);
    return this.moved();
  }

  help(this: Pinned<SyntaxError>, text: Cow<string, string>): SyntaxError {
    "use inline";
    this.oxcDetails.help = text;
    return this.moved();
  }

  help_2(this: Pinned<SyntaxError>, text: string): SyntaxError {
    "use inline";
    this.oxcDetails.help = { kind: CowKind.Borrowed, value: text } as Cow<string, string>;
    return this.moved();
  }

  help_3(this: Pinned<SyntaxError>, text: string): SyntaxError {
    "use inline";
    this.oxcDetails.help = { kind: CowKind.Owned, value: text } as Cow<string, string>;
    return this.moved();
  }

  note(this: Pinned<SyntaxError>, text: string): SyntaxError {
    "use inline";
    this.oxcDetails.note = { kind: CowKind.Borrowed, value: text } as Cow<string, string>;
    return this.moved();
  }

  stage(this: Pinned<SyntaxError>, stage: Stage): SyntaxError {
    "use inline";
    this.oxcDetails.stage = stage;
    return this.moved();
  }

  /** `OxcDetails.noticed` */
  noticedAt(this: Pinned<SyntaxError>, at: u32): SyntaxError {
    "use inline";
    this.oxcDetails.noticed = at;
    return this.moved();
  }
}

/**
 * Everything oxlint prints for an error besides the message and the first label's position, plus what determines the
 * error's order.
 */
export class OxcDetails implements Value {
  constructor(
    /** 1038 for `TS(1038)`. 0 if the error has no code. */
    public code: u16,
    /** The first label's text. */
    public firstLabel: Cow<string, string>,
    /** The other labels' spans and texts, in oxlint's order. */
    readonly labels: Inline<Pinned<Vec<[Span, Cow<string, string>]>>>,
    public help: Cow<string, string>,
    public note: Cow<string, string>,
    public stage: Stage,
    /**
     * The offset oxlint sorts this error by when it prints a file's errors, if that isn't the start of the last label.
     * `u32::MAX` means oxc reports it after it has finished the file.
     */
    public noticed: u32 | null,
  ) {}

  moved(): OxcDetails {
    return new OxcDetails(this.code, this.firstLabel, this.labels.moved(), this.help, this.note, this.stage, this.noticed);
  }

  become(this: Pinned<OxcDetails>, other: OxcDetails): void {
    this.code = other.code;
    this.firstLabel = other.firstLabel;
    this.labels.become(other.labels);
    this.help = other.help;
    this.note = other.note;
    this.stage = other.stage;
    this.noticed = other.noticed;
  }

  static default(): OxcDetails {
    "use inline";
    return new OxcDetails(
      /* code */ 0,
      /* firstLabel */ cowDefault_739<string, string>(stringDefault),
      /* labels */ new Vec<[Span, Cow<string, string>]>(),
      /* help */ cowDefault_739<string, string>(stringDefault),
      /* note */ cowDefault_739<string, string>(stringDefault),
      Stage.Semantic,
      /* noticed */ null,
    );
  }
}

/** The part of oxc that reports an error. */
export const enum Stage {
  /**
   * The semantic pass, which builds the scopes. It reports everything it finds, and doesn't run if the parser
   * reported an error.
   */
  Semantic,
  /** The parser, which recovers and continues. */
  Parser,
  /** The parser, which gives up. Nothing after this error is reported. */
  Fatal,
}

/** `OxcDetails.noticed`, or where the last label starts. */
export function syntaxErrorOrder(self: Pinned<SyntaxError>): u32 {
  "use inline";
  const last = self.oxcDetails.labels.length > 0 ? self.oxcDetails.labels.room[self.oxcDetails.labels.length - 1][0].start : self.at;
  return self.oxcDetails.noticed ?? last;
}

/** True if this file's ESLint parser doesn't report `diagnostic`. */
function isTolerated(file: File, diagnostic: Pinned<Diagnostic>): boolean {
  // ESLint's parsers don't parse JSDoc.
  if (isInJsdoc(file, diagnostic.start)) return true;
  const language = file.language;
  const isEspree = language.parser === Parser.Espree;
  switch (diagnostic.code) {
    case 1121:
    case 1487:
    case 1488:
    case 1489:
      // Octal literals and escapes, `\8`, `08`. They're errors only in strict mode, but TypeScript's parser always
      // reports them.
      // oxlint decides by whether the file has `import` or `export`. Don't reject a file that oxlint might
      // accept.
      return !language.rejectsWhatParserRejects || (isEspree && language.sourceType !== SourceType.Module && !language.impliedStrict);
    case 2880:
      // `import a from "a" assert { .. }`, which typescript-estree accepts.
      return true;
    case 18030:
      // `a?.#b`
      return isEspree;
    default:
      return false;
  }
}

/**
 * The first error from TypeScript's parser that isn't tolerated. `Some(None)` means the parser failed without a
 * diagnostic.
 */
export function firstParserError(file: File): Pinned<Diagnostic> | null | undefined {
  if (!file.hasParseErrors) return undefined;
  const first =
    file.hir.diagnostics.find(item => {
      if (item.kind !== DiagnosticKind.Parse) return false;
      return !isTolerated(file, item);
    }) ?? null;
  if (first !== null) return first;
  if (first === null) {
    if ((file.hir.diagnostics.find(item => item.kind === DiagnosticKind.Parse) ?? null) !== null) return undefined;
  }
  return null;
}

/**
 * Translates the errors from TypeScript's parser that aren't tolerated into oxc's wording, up to the first one where
 * oxc's parser gives up. Also returns that one's index in the file's diagnostics and the offset TypeScript's parser
 * reports it at.
 */
function parserErrorsForOxc(file: File): [Pinned<Records<SyntaxError>>, [usize, u32] | null] {
  "use inline";
  if (file.hasParseErrors) return toOxcErrors(file, file.hir.diagnostics);
  return [new Records<SyntaxError>(), null];
}

/** `parserErrorsForOxc` for the given `diagnostics`. */
export function toOxcErrors(file: File, diagnostics: Lasting<Diagnostic[]>): [Pinned<Records<SyntaxError>>, [usize, u32] | null] {
  const all = pinned(new Records<SyntaxError>());
  // TypeScript's parser doesn't recover well from an invalid character (1127), but oxc's lexer continues. After the
  // first one, only errors about other invalid characters are used.
  let firstInvalidCharacter: [usize, u32] | null = null;
  for (let i = 0; i < diagnostics.length; i++) {
    const it = diagnostics[i];
    if (it.kind !== DiagnosticKind.Parse) continue;
    if (isTolerated(file, it)) continue;
    if (firstInvalidCharacter !== null && it.code !== 1127) continue;
    const errors = pinned(translateTypescriptError(file, it));
    if (errors.length === 0) {
      const message = pinned(new Buf());
      const category = semaMessagesMessage(it.code);
      if (category !== null) {
        const text = category[1];
        format(message, text, it.args);
      } else {
        message.addText("Unexpected token");
      }
      const error = pinned(new SyntaxError(/* at */ it.start, it.end, message.moved(), OxcDetails.default()));
      errors.push(error.stage(Stage.Fatal));
    }
    // Nothing can follow an unterminated comment.
    const isLast = it.code === 1010 || errors.all().some(x => x.oxcDetails.stage === Stage.Fatal);
    all.add(errors.all());
    errors.length = 0;
    if (isLast) return [all, firstInvalidCharacter ?? [i, it.start]];
    if (it.code === 1127) firstInvalidCharacter = firstInvalidCharacter ?? [i, it.start];
  }
  if (firstInvalidCharacter !== null) return [all, firstInvalidCharacter];
  // The parser failed without a diagnostic.
  if (all.length === 0) {
    let found: [usize, Pinned<Diagnostic>] | null = null;
    for (let item = 0; item < diagnostics.length; item++) {
      const diagnostic = diagnostics[item];
      if (diagnostic.kind !== DiagnosticKind.Parse) continue;
      found = [item, diagnostic];
      break;
    }
    if (found === null) {
      const error = pinned(new SyntaxError(/* at */ 0, /* end */ 0, /* message */ Buf.ofText("Unexpected token"), OxcDetails.default()));
      all.push(error.stage(Stage.Fatal));
    }
  }
  return [all, null];
}

/**
 * Counts the syntax errors in a file that is linted anyway. TypeScript's parser defers them to the checker, and
 * typescript-estree doesn't report them: `var a,` at the end of a line, `class A extends B, {}`. A fix must not add
 * one.
 */
export function toleratedErrors(file: File): usize {
  let count = 0;
  for (const diagnostic of file.hir.diagnostics) {
    const kind = diagnostic.kind;
    if (!(
      (kind === DiagnosticKind.Parse || kind === DiagnosticKind.Js || kind === DiagnosticKind.Grammar) &&
      !isInJsdoc(file, diagnostic.start)
    ))
      continue;
    count++;
  }
  if (!hasRareSyntax(file, ODD_DECLARATION)) return count;
  // The parser has no diagnostic for a declaration list that ends with a comma.
  const text = file.hir.text;
  const all = file.stmtsOf(StmtTag.Var);
  let count2 = 0;
  for (const item of all) {
    const it = StmtStmt.fromRaw(file, item);
    const raw = it.tryRaw();
    const stmtKind = raw !== null ? raw.kind : null;
    if (!(stmtKind !== null && stmtKind.kind === StmtKindTag.Var)) continue;
    const [from, to]: [usize, usize] = stmtKind.value.range();
    const declarations: Lasting<VarDecl[]> = from <= to && to <= file.hir.varDecls.length ? subarray(file.hir.varDecls, from, to) : [];
    const after: u32 | null = declarations.length > 0 ? skipTrivia(text, declarations[declarations.length - 1].loc.end) : null;
    if (!(after !== null && after < text.length && text[after] === ch(","))) continue;
    count2++;
  }
  return count + count2;
}

/**
 * Counts the illegal redeclarations in the file: a name declared again in the same scope, such as two imports, an
 * import and a `const`, or two `let`. In JavaScript espree rejects a file like that. In TypeScript only the type
 * checker reports it (TS2300, TS2451, TS2440). Declarations that TypeScript merges don't count: overloads, an
 * interface and a class, a namespace and a function, a type and a value. This builds the file's scopes, so only call
 * it on text whose fixes will be applied or that fixes produced.
 */
export function redeclarations(file: File): usize {
  return countOfRedeclarations(file);
}

/**
 * True if the config's parser is neither espree nor typescript-eslint's, and the file has what we consider a syntax
 * error. That parser may accept the file, but our tree has holes that no rule expects.
 */
export function mayBeMisread(file: File): boolean {
  "use inline";
  return (
    file.language.parser === Parser.Other &&
    (firstParserError(file) !== undefined || syntaxTypescriptEstreeFirstError(file, false) !== null)
  );
}

/** The message for a file that ESLint's parser throws on. No rules run on such a file. */
export function parseError(file: File): Pinned<LintMessage> | null {
  const all = parseErrors(file).all();
  const errors = parseErrors(file).all();
  return 0 < errors.length ? errors[0] : null;
}

/**
 * `parseError`, plus any further errors oxlint prints for the file, in oxlint's order. ESLint's parsers throw only
 * one.
 */
function parseErrors(file: File): Vec<Pinned<LintMessage>> {
  return parseErrorsAndStage(file)[0].moved();
}

/**
 * `parseErrors`, and true if they come from a parser. False means oxc parsed the file and its semantic pass
 * reported them.
 */
export function parseErrorsAndStage(file: File): [Pinned<Vec<Pinned<LintMessage>>>, boolean] {
  const parser = file.language.parser;
  // This error has no position.
  if (parser === Parser.Espree) {
    const message = invalidParserOptions(file);
    if (message !== null) {
      const optionsError = pinned(
        new LintMessage(
          /* ruleId */ null,
          Severity.Error,
          concat(letters("Parsing error: "), message.bytes()),
          /* messageId */ null,
          /* line */ 0,
          /* column */ 0,
          /* end */ null,
          /* isFatal */ true,
          /* claim */ null,
          /* fix */ null,
          /* suggestions */ new Records<Suggestion>(),
          new Vec<Suppression>(),
          /* commentsApplyAt */ null,
          NotNumbers.default(),
          /* details */ null,
          /* constantHelp */ null,
          /* reported */ 0,
        ),
      );
      return [vecOf<Pinned<LintMessage>>([optionsError]), true];
    }
  }
  if (!file.language.rejectsWhatParserRejects) {
    const [parserErrors, stop] = parserErrorsForOxc(file);
    const all = pinned(oxcErrors(file, parserErrors, stop !== null ? stop[0] : null, false));
    const isFromParser = all.all().some(x => x.oxcDetails.stage !== Stage.Semantic);
    const syntaxErrors = all.all();
    const messages = pinned(new Vec<Pinned<LintMessage>>());
    messages.reserve(syntaxErrors.length);
    for (const syntaxError of syntaxErrors) messages.push(messageOf(file, syntaxError));
    return [messages, isFromParser];
  }
  const diagnostic = firstParserError(file);
  let parserError: [Pinned<Diagnostic> | null, Pinned<SyntaxError>] | null;
  if (diagnostic !== undefined) {
    const message = pinned(new Buf());
    let diagnostic2: [Pinned<Diagnostic>, string] | null;
    if (diagnostic !== null) {
      const f = (it: Pinned<Diagnostic>): [Pinned<Diagnostic>, string] | null => {
        const category = semaMessagesMessage(it.code);
        if (category === null) return null;
        return [it, category[1]];
      };
      diagnostic2 = f(diagnostic);
    } else {
      diagnostic2 = null;
    }
    if (diagnostic2 !== null) {
      const [it, text] = diagnostic2;
      format(message, text, it.args);
    } else {
      message.addText("Unexpected token");
    }
    parserError = [
      diagnostic,
      new SyntaxError(
        /* at */ diagnostic !== null ? diagnostic.start : 0,
        diagnostic !== null ? diagnostic.end : 0,
        message.moved(),
        OxcDetails.default(),
      ),
    ];
  } else {
    parserError = null;
  }
  let errors: Pinned<Records<SyntaxError>>;
  if (parser === Parser.TypeScript && parserError === null) {
    // typescript-estree converts the tree only if the parser reported no errors.
    const it = syntaxTypescriptEstreeFirstError(file, false);
    const all: Lasting<Pinned<SyntaxError>[]> = it !== null ? [it] : [];
    const records = pinned(new Records<SyntaxError>());
    records.reserve(all.length);
    for (const item of all) records.push(item);
    errors = records;
  } else if (parser === Parser.Espree) {
    const diagnostic: [Pinned<Diagnostic> | null, u32] | null = parserError !== null ? [parserError[0], parserError[1].at] : null;
    const it = syntaxEspreeFirstError(file, diagnostic);
    const all: Lasting<Pinned<SyntaxError>[]> = it !== null ? [it] : [];
    const records = pinned(new Records<SyntaxError>());
    records.reserve(all.length);
    for (const item of all) records.push(item);
    errors = records;
  } else {
    const it = parserError !== null ? parserError[1] : null;
    const all: Lasting<Pinned<SyntaxError>[]> = it !== null ? [it] : [];
    const records = pinned(new Records<SyntaxError>());
    records.reserve(all.length);
    for (const item of all) records.push(item);
    errors = records;
  }
  const all = errors.all();
  const messages = pinned(new Vec<Pinned<LintMessage>>());
  messages.reserve(all.length);
  for (const item of all) messages.push(messageOf(file, item));
  return [messages, true];
}

function messageOf(file: File, error: Pinned<SyntaxError>): LintMessage {
  const parser = file.language.parser;
  const at = position(file, error.at);
  let end: [u32, u32] | null;
  if (!file.language.rejectsWhatParserRejects) {
    const rest = error.at <= file.hir.text.length ? cut(file.hir.text, error.at) : NOTHING;
    let offset: u32;
    if (error.end === 0xffffffff) {
      offset = error.at;
    } else if (error.end === 0) {
      offset = (error.at + (tokenLen(rest) >>> 0)) >>> 0;
    } else {
      const end = error.end;
      offset = end;
    }
    const end2 = position(file, offset);
    end = [end2.line, (end2.column + 1) >>> 0];
  } else {
    end = null;
  }
  const { code, firstLabel } = error.oxcDetails;
  const labels = pinned(error.oxcDetails.labels.moved());
  const { help, note } = error.oxcDetails;
  const hasDetails =
    code !== 0 ||
    cowDeref2<string>(firstLabel) !== "" ||
    labels.length !== 0 ||
    cowDeref2<string>(help) !== "" ||
    cowDeref2<string>(note) !== "";
  let details: Gc<Ref<Details>> | null;
  if (hasDetails) {
    const all = labels.all();
    const vec = pinned(new Vec<[[u32, u32], [u32, u32], Cow<string, string>]>());
    vec.reserve(all.length);
    for (const item of all) {
      const span = item[0];
      const it = position(file, span.start);
      const line = it.line;
      const x = (it.column + 1) >>> 0;
      const it2 = position(file, span.end);
      vec.push([[line, x], [it2.line, (it2.column + 1) >>> 0], item[1]]);
    }
    details = boxed(new Details(firstLabel, /* labels */ vec, help, note, code));
  } else {
    details = null;
  }
  // typescript-estree counts the column of an error from 0, espree from 1.
  return new LintMessage(
    /* ruleId */ null,
    Severity.Error,
    concat(letters("Parsing error: "), error.message.bytes()),
    /* messageId */ null,
    at.line,
    (at.column + bitOf(parser !== Parser.TypeScript)) >>> 0,
    end,
    /* isFatal */ true,
    /* claim */ null,
    /* fix */ null,
    /* suggestions */ new Records<Suggestion>(),
    new Vec<Suppression>(),
    /* commentsApplyAt */ null,
    NotNumbers.default(),
    details,
    /* constantHelp */ null,
    /* reported */ 0,
  );
}

/**
 * True if oxlint silently skips this file, which it can't parse, because it's JavaScript and its first comment has
 * `@flow`. If oxc can parse the file, oxlint still prints the semantic pass's errors. oxc only sees the comments its
 * lexer got past, so if it gives up, that's the comments before the bad token.
 */
export function isFlow(file: File): boolean {
  const left = pinned(comments(file));
  let first: Span | null = null;
  for (let next = left.next(); next !== null; next = left.next()) {
    const span = next.span();
    if (!startsWithText(slice(file, span), "#!")) {
      first = span;
      break;
    }
  }
  if (!(first !== null && file.isJs)) return false;
  if (!contains(slice(file, first), letters("@flow"))) return false;
  // oxc recovers from some errors and continues to the end of the file.
  const parserErrors = parserErrorsForOxc(file);
  let givesUpAt: u32 | null;
  if (parserErrors[1] !== null) {
    givesUpAt = parserErrors[1][1];
  } else {
    if (parserErrors[1] === null && parserErrors[0].length !== 0) {
      givesUpAt = null;
    } else {
      const typescript = typescriptInJavascript(file);
      givesUpAt = typescript !== null ? typescript.at : null;
    }
  }
  return givesUpAt === null || first.start < givesUpAt;
}

/**
 * Prettier's `isFlowFile`. If true, Prettier parses the file with `babel-flow` instead of `babel`. That's the case if
 * a comment before the code has `@flow` or `@noflow`, or the file name ends with `.js.flow`.
 */
export function isFlowFile(text: Bytes, path: Bytes): boolean {
  const afterShebang = startsWithText(text, "#!") ? (indexOfAny(text, letters("\n\r")) ?? text.length) : 0;
  const code = skipTrivia(text, afterShebang >>> 0);
  let comments: Bytes = afterShebang <= code && code <= text.length ? cut(text, afterShebang, code) : NOTHING;
  for (;;) {
    const at = indexOfCharUsize(comments, ch("@"));
    if (at === null) break;
    comments = cut(comments, at + 1);
    const word = stripPrefix(stripPrefix(comments, "no") ?? comments, "flow");
    if (
      word !== null &&
      !(
        word.length > 0 &&
        ((word[0] >= 97 && word[0] <= 122) || (word[0] >= 65 && word[0] <= 90) || (word[0] >= 48 && word[0] <= 57) || word[0] === 95)
      )
    )
      return true;
  }
  return endsWithText(path, ".js.flow");
}

/** How to treat TypeScript syntax in a JavaScript file: `var a: T`, `a as T`, `interface A {}`, `class A<T> {}`. */
export const enum TypesInJavaScript {
  /**
   * `babel` throws. Prettier picks `babel` for a `.js`, `.jsx`, `.mjs` or `.cjs` file and for a `js` block in
   * Markdown.
   */
  Rejected,
  /**
   * The user explicitly chose `flow`, `babel-flow`, `typescript` or `babel-ts` as the parser. Some of Prettier's own
   * tests do too and list `babel` as failing: `js/babel-plugins/typescript.js` is `const x: number = 0;`.
   */
  Tolerated,
}

/** True if Prettier refuses to format the file. `types` controls how TypeScript syntax in JavaScript is treated. */
export function rejectedByPrettierWith(file: File, types: TypesInJavaScript): boolean {
  return prettierRejection(file, types) !== null;
}

/** The reason Prettier refuses to format a file. */
export class Rejection implements Value {
  constructor(
    /**
     * Doesn't include the position. For a TypeScript file this is Prettier's wording. For a JavaScript file it's the
     * wording of TypeScript's parser or acorn, where Prettier would print Babel's.
     */
    readonly message: Pinned<Buf>,
    /** Byte offset in the file. */
    readonly at: u32,
  ) {}
}

/** Like `rejectedByPrettierWith`, but returns the reason. */
export function prettierRejection(file: File, types: TypesInJavaScript): Rejection | null {
  return rejection(file, types, true);
}

/**
 * The reason oxfmt refuses to format a file, which is the first error oxc's parser reports. The file must have been
 * parsed with oxlint's settings. oxfmt doesn't run the semantic pass or parse regular expressions.
 */
export function oxfmtRejection(file: File): Rejection | null {
  const [parserErrors, stop] = parserErrorsForOxc(file);
  const all = pinned(oxcErrors(file, parserErrors, stop !== null ? stop[0] : null, true));
  all.all();
  const allSyntaxErrors = all.all();
  if (0 < allSyntaxErrors.length) {
    const it = allSyntaxErrors[0];
    return new Rejection(it.message.moved(), it.at);
  }
  return null;
}

function rejection(file: File, types: TypesInJavaScript, findsCandidates: boolean): Rejection | null {
  // `import a from "a" assert { .. }` is accepted. `typescript` accepts it. `babel` doesn't, but Prettier's own tests
  // format such JavaScript files with other parsers, and rejecting them wouldn't help anyone.
  if (file.hasParseErrors) {
    const it =
      file.hir.diagnostics.find(item => item.kind === DiagnosticKind.Parse && item.code !== 2880 && !isInJsdoc(file, item.start)) ?? null;
    if (it !== null) {
      const message = pinned(new Buf());
      const category = semaMessagesMessage(it.code);
      if (category !== null) {
        const text = category[1];
        format(message, text, it.args);
      } else {
        message.addText("Unexpected token");
      }
      return new Rejection(message, it.start);
    }
    if (!file.hir.diagnostics.some(x => x.kind === DiagnosticKind.Parse)) return new Rejection(Buf.ofText("Unexpected token"), 0);
  }
  if (!file.isJs) {
    const it = syntaxTypescriptEstreeFirstError(file, true);
    return it !== null ? new Rejection(it.message.moved(), it.at) : null;
  }
  if (file.isFlow || isFlowFile(file.hir.text, file.path)) {
    const it = babelRejection(file, findsCandidates);
    return it !== null ? new Rejection(it.message.moved(), it.at) : null;
  }
  // Rejected even where types are tolerated: `type A = 1`, `a!`, a function without a body, decorators on both sides
  // of `export`.
  const isStrict = types === TypesInJavaScript.Rejected;
  let best: Pinned<Diagnostic> | null = null;
  let top: u32 | null = null;
  for (const diagnostic of file.hir.diagnostics) {
    let holds: boolean = isStrict && diagnostic.kind === DiagnosticKind.Js;
    if (!holds) {
      const kind = diagnostic.kind;
      let holds2: boolean = kind === DiagnosticKind.Js || kind === DiagnosticKind.Grammar;
      if (holds2) {
        switch (diagnostic.code) {
          case 1206:
          case 8008:
          case 8013:
          case 8017:
          case 8038:
            holds2 = true;
            break;
          default:
            holds2 = false;
        }
      }
      holds = holds2;
    }
    if (!(holds && !isInJsdoc(file, diagnostic.start))) continue;
    const key = diagnostic.start;
    if (top === null || orderOf(key, top) < 0) {
      best = diagnostic;
      top = key;
    }
  }
  let declarationRejection: Rejection | null;
  if (isStrict) {
    let rejection2: Rejection | null = null;
    for (const stmt of body(file).each(StmtStmt)) {
      const f = (it: StmtStmt): Rejection | null => {
        // The parser has no diagnostic for `declare module "a" {}`, `declare global {}` or `export as namespace A`. Babel
        // parses `declare` as an identifier, and after `export` it expects the `{` of `export {}`.
        const start = it.span().start;
        const afterFirstToken = (start + (tokenLen(start <= file.hir.text.length ? cut(file.hir.text, start) : NOTHING) >>> 0)) >>> 0;
        const raw = it.tryRaw();
        if (raw === null) return null;
        const kind = raw.kind;
        if (kind.kind === StmtKindTag.Module) return new Rejection(Buf.ofText("Missing semicolon."), afterFirstToken);
        if (kind.kind === StmtKindTag.ExportAsNamespace) {
          return new Rejection(Buf.ofText('Unexpected token, expected "{"'), skipTrivia(file.hir.text, afterFirstToken));
        }
        return null;
      };
      const stmtF = f(stmt);
      if (stmtF !== null) {
        rejection2 = stmtF;
        break;
      }
    }
    declarationRejection = rejection2;
  } else {
    declarationRejection = null;
  }
  // Babel throws immediately at code it can't parse. It recovers from an early error, and Prettier throws that one at
  // the end.
  let rejection2: Rejection | null;
  if (best !== null) {
    const message = pinned(new Buf());
    const category = semaMessagesMessage(best.code);
    if (category !== null) {
      const text = category[1];
      format(message, text, best.args);
    } else {
      message.addText("Unexpected token");
    }
    rejection2 = new Rejection(message, best.start);
  } else {
    rejection2 = null;
  }
  let best2: Rejection | null = null;
  let top2: u32 | null = null;
  for (const item of [rejection2, declarationRejection] as const) {
    if (item === null) continue;
    const key = item.at;
    if (top2 === null || orderOf(key, top2) < 0) {
      best2 = item;
      top2 = key;
    }
  }
  if (best2 !== null) return best2;
  const it = babelRejection(file, findsCandidates);
  return it !== null ? new Rejection(it.message.moved(), it.at) : null;
}
