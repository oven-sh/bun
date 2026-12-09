"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, cut, endsWithText, isSame, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { optionU32AndU32Cmp } from "../../common/answers.ts";
import type { LintResult } from "./index.ts";
import { LintMessage, type RuleId, ruleIdEq } from "./message.ts";

/** ESLint's `MAX_AUTOFIX_PASSES`. */
export const MAX_AUTOFIX_PASSES: usize = 10;

/** The result of `applyFixes`. */
class FixerFixed implements Value {
  constructor(
    /** True if any message had a fix that should be applied. */
    readonly isFixed: boolean,
    readonly output: Pinned<Buf>,
    /** The messages that weren't fixed, sorted by position. */
    readonly remaining: Pinned<Vec<Pinned<LintMessage>>>,
    /** The rules whose fixes are in `output`. */
    readonly applied: Pinned<Vec<RuleId>>,
    /** Number of fixes applied to produce `output`. */
    readonly count: usize,
  ) {}
}

/** The byte order mark. */
const BYTE_ORDER_MARK: Bytes = bytesOf("\xef\xbb\xbf");

/**
 * ESLint's `SourceCodeFixer.applyFixes`. A fix that overlaps or touches an already applied fix
 * waits for the next pass. `shouldFix` is ESLint's `fix` option as a function. Unlike ESLint,
 * this doesn't count a no-op fix as a fix.
 */
export function applyFixes(
  text: Bytes,
  messages: Pinned<Vec<Pinned<LintMessage>>>,
  shouldFix: (a: Pinned<LintMessage>) => boolean,
): FixerFixed {
  const all = messages.all();
  const yes = pinned(new Vec<Pinned<LintMessage>>());
  const no = pinned(new Vec<Pinned<LintMessage>>());
  for (const item of all) {
    if (item.fix !== null) yes.push(item);
    else no.push(item);
  }
  if (yes.length === 0)
    return new FixerFixed(
      /* isFixed */ false,
      /* output */ Buf.of(text),
      /* remaining */ no,
      /* applied */ new Vec<RuleId>(),
      /* count */ 0,
    );
  sortSliceByKey(
    yes.all(),
    (it: Pinned<LintMessage>): [u32, u32] | null => {
      const fix = it.fix;
      return fix !== null ? [fix.span.start, fix.span.end] : null;
    },
    optionU32AndU32Cmp,
  );
  const output = pinned(new Buf(text.length));
  let last: usize | null = null;
  let isFixed: boolean = false;
  const applied = pinned(new Vec<RuleId>());
  let count: usize = 0;
  for (const message of yes.all()) {
    const fix = message.fix;
    if (!(fix !== null && shouldFix(message))) {
      no.push(message);
      continue;
    }
    const { start, end } = fix.span;
    // The fix is a no-op, so the next run would report the same message again.
    if (start <= end && end <= text.length && isSame(cut(text, start, end), fix.text.bytes())) {
      no.push(message);
      continue;
    }
    isFixed = true;
    if ((last !== null && last >= start) || start > end) {
      no.push(message);
      continue;
    }
    // A range can extend past the text, as with `String.prototype.slice`.
    output.add(cut(text, Math.min(last ?? 0, text.length), Math.min(start, text.length)));
    // ESLint's "Remove BOM": the mark in the fix replaces the existing one.
    if (start === BYTE_ORDER_MARK.length && startsWith(text, BYTE_ORDER_MARK) && startsWith(fix.text.bytes(), BYTE_ORDER_MARK))
      output.length = 0;
    output.add(fix.text.bytes());
    last = end as usize | null;
    count++;
    const rule = message.ruleId;
    if (rule !== null && !applied.all().some(other => ruleIdEq(other, rule))) applied.push(rule);
  }
  output.add(cut(text, Math.min(last ?? 0, text.length)));
  LintMessage.sort(no.all());
  return new FixerFixed(isFixed, output, /* remaining */ no, applied, count);
}

/** The result of `verifyAndFix`. */
class FixReport implements Value {
  constructor(
    /** True if the text changed. */
    readonly isFixed: boolean,
    /** Number of fixes applied to produce `output`, over all passes. */
    readonly fixes: usize,
    readonly output: Pinned<Buf>,
    /** The remaining messages, which are about `output`. */
    readonly result: Pinned<LintResult>,
    /** The fixes undo each other, so fixing stopped. ESLint warns about it. */
    readonly isCircular: boolean,
    /**
     * Rules whose fixes were applied in the pass that [broke the syntax](breaks_syntax). `output` is the text before
     * that pass.
     */
    readonly brokenBy: Pinned<Vec<RuleId>> | null,
  ) {}
}

function isFatal(result: Pinned<LintResult>): boolean {
  "use inline";
  return result.messages.length !== 0 && result.messages.all().every(x => x.isFatal);
}

/**
 * True if the text can't be parsed. The message about an unreadable config comment is fatal too, but isn't a parse
 * error.
 */
export function isParseError(message: Pinned<LintMessage>): boolean {
  "use inline";
  return message.isFatal && startsWithText(message.message.bytes(), "Parsing error: ");
}

/**
 * True if the fixes that produced the text that `result` describes must be rolled back. Either the text doesn't parse,
 * or it has more [errors that the parser tolerates](LintResult::tolerated_errors) than the text before the fixes,
 * which had `toleratedBefore`. Otherwise the next pass would run on broken code, and rolling back only that pass
 * would keep the broken code.
 */
export function breaksSyntax(result: Pinned<LintResult>, toleratedBefore: usize): boolean {
  return (isFatal(result) && result.messages.all().every(x => isParseError(x))) || result.toleratedErrors > toleratedBefore;
}

/** oxlint's error for a name that's declared twice. It doesn't come from oxc's parser, which accepts such code. */
export function isRedeclaration(message: Pinned<LintMessage>): boolean {
  "use inline";
  return (
    startsWithText(message.message.bytes(), "Parsing error: Identifier `") &&
    endsWithText(message.message.bytes(), "` has already been declared")
  );
}

/**
 * The report to return when a pass's fixes are rolled back. `before` is the text before that pass. `wasFixed` tells
 * whether earlier passes had already changed it, and `fixes` is how many fixes they applied.
 */
function rolledBackReport(
  before: Pinned<Buf>,
  given: [Pinned<Vec<RuleId>>, boolean, usize],
  lint: (a: Bytes, b: boolean) => Pinned<LintResult>,
): FixReport {
  "use inline";
  const [rules, wasFixed, fixes] = given;
  return new FixReport(
    /* isFixed */ wasFixed,
    fixes,
    /* output */ before,
    /* result */ lint(before.bytes(), false),
    /* isCircular */ false,
    /* brokenBy */ rules,
  );
}

/**
 * ESLint's `Linter.verifyAndFix`: lints and fixes until nothing is left to fix, at most ten times. `lint` parses and
 * lints the given text. Its second argument is `true` if fixes have just produced that text. Unlike ESLint, this rolls
 * back a pass whose fixes [break the syntax](breaks_syntax).
 */
export function verifyAndFix(
  text: Bytes,
  shouldFix: (a: Pinned<LintMessage>) => boolean,
  lint: (a: Bytes, b: boolean) => Pinned<LintResult>,
): FixReport {
  let current: Pinned<Buf> = Buf.of(text);
  let previous: Pinned<Buf> | null = null;
  let isFixed: boolean = false;
  let isCircular: boolean = false;
  let fixes: usize = 0;
  // About the previous pass: the rules whose fixes it applied, then `isFixed` and `fixes` as they were before it.
  let lastPass: [Pinned<Vec<RuleId>>, boolean, usize] | null = null;
  // `LintResult.toleratedErrors` for `previous`.
  let toleratedBefore: usize = 0;
  let passes: usize = 0;
  for (;;) {
    passes++;
    let result = lint(current.bytes(), passes > 1);
    const fatal = isFatal(result);
    if (breaksSyntax(result, toleratedBefore)) {
      const before = previous;
      previous = null;
      const pass = lastPass;
      lastPass = null;
      if (before !== null && pass !== null) return rolledBackReport(before, pass, lint);
    }
    toleratedBefore = result.toleratedErrors;
    const messages = pinned(result.messages.taken());
    const fixed = applyFixes(current.bytes(), messages, shouldFix);
    result.messages.become(fixed.remaining);
    if (fatal) return new FixReport(isFixed, fixes, /* output */ current, result, isCircular, /* brokenBy */ null);
    lastPass = [fixed.applied, isFixed, fixes];
    isFixed ||= fixed.isFixed;
    fixes += fixed.count;
    const secondPrevious = previous;
    previous = null;
    const old = current;
    current = fixed.output;
    previous = old;
    if (passes > 1 && secondPrevious !== null && isSame(secondPrevious.bytes(), current.bytes())) isCircular = true;
    if (isCircular || !fixed.isFixed || passes >= MAX_AUTOFIX_PASSES) {
      // The messages are about the text before the last fixes.
      if (fixed.isFixed) {
        result = lint(current.bytes(), true);
        if (breaksSyntax(result, toleratedBefore)) {
          const before = previous;
          previous = null;
          const pass = lastPass;
          lastPass = null;
          if (before !== null && pass !== null) return rolledBackReport(before, pass, lint);
        }
      }
      return new FixReport(isFixed, fixes, /* output */ current, result, isCircular, /* brokenBy */ null);
    }
  }
}
