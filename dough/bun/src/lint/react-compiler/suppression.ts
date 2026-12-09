"use on demand";
"use among threads";
import { stripPrefix, trimAscii } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, isText, startsWithText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { trimmedText } from "../../../rust/texts.ts";
import { Vec, partitionPoint, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, latin1, letters, subarray } from "dough";
import { contains, indexOf, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { DetailKind, Finding, Suggestion } from "./finding.ts";
import type { File } from "../runner.ts";
import { lineOf } from "../source.ts";
import type { Span } from "../span.ts";
import { TokenKind, type TokensToken, comments } from "../tokens/index.ts";
import { CompilerSuggestionOperation, ErrorCategory } from "../../react-compiler/diagnostics/index.ts";

/**
 * From the comment that disables a rule to the one that enables it again. For `eslint-disable-next-line` both are the
 * same comment. For `eslint-disable` there's no `enableComment`: see `findProgramSuppressions`.
 */
class SuppressionRange implements Value {
  constructor(
    readonly disableComment: TokensToken,
    readonly enableComment: TokensToken | null,
  ) {}
}

/** A file's suppressions. Each list is in file order. */
export class ProgramSuppressions implements Value {
  constructor(
    /** From `eslint-disable-next-line`. */
    readonly nextLine: Pinned<Vec<SuppressionRange>>,
    /** From `eslint-disable`. */
    readonly block: Pinned<Vec<SuppressionRange>>,
  ) {}

  static default(): ProgramSuppressions {
    "use inline";
    return new ProgramSuppressions(new Vec<SuppressionRange>(), new Vec<SuppressionRange>());
  }

  /**
   * The suppressions that are inside the function or wrap it, in file order. One without an end always qualifies,
   * whether it's before or after the function.
   */
  filterSuppressionsThatAffectFunction(fnStart: u32, fnEnd: u32): Vec<SuppressionRange> {
    const self = this;
    // A single comment can't wrap a function, so only those that start inside it are candidates.
    const first = partitionPoint(self.nextLine.room, 0, self.nextLine.length, it => it.disableComment.raw.start <= fnStart);
    const after = partitionPoint(self.nextLine.room, 0, self.nextLine.length, it => it.disableComment.raw.start < fnEnd);
    const all: Lasting<SuppressionRange[]> =
      first <= after && after <= self.nextLine.length ? subarray(self.nextLine.room, first, after) : [];
    const vec = pinned(new Vec<SuppressionRange>());
    for (const item of all) {
      const disableStart = item.disableComment.raw.start;
      const enableComment = item.enableComment;
      const enableEnd = enableComment !== null ? enableComment.raw.end : null;
      if (!(
        (disableStart > fnStart && (enableEnd === null || enableEnd < fnEnd)) ||
        (disableStart < fnStart && (enableEnd === null || enableEnd > fnEnd))
      ))
        continue;
      vec.push(item);
    }
    let nextLine = vec.all();
    const suppressionsInScope = pinned(new Vec<SuppressionRange>());
    for (const block of self.block.all()) {
      const disableStart = block.disableComment.raw.start;
      const enableComment = block.enableComment;
      const enableEnd = enableComment !== null ? enableComment.raw.end : null;
      if (!(
        (disableStart > fnStart && (enableEnd === null || enableEnd < fnEnd)) ||
        (disableStart < fnStart && (enableEnd === null || enableEnd > fnEnd))
      ))
        continue;
      for (;;) {
        const left = nextLine;
        if (!(left.length > 0 && left[0].disableComment.raw.start < block.disableComment.raw.start)) break;
        nextLine = subarray(left, 1);
        const suppression: SuppressionRange | null = left[0];
        if (suppression === null) break;
        suppressionsInScope.push(suppression);
      }
      suppressionsInScope.push(block);
    }
    for (const item of nextLine) suppressionsInScope.push(item);
    return suppressionsInScope.moved();
  }
}

/**
 * The comment's text without `//` or `/* * /`, trimmed like `str::trim`. oxc also strips two characters from a `<!--`,
 * so that's never a suppression.
 */
function commentValue(comment: TokensToken): Bytes {
  const text = comment.text();
  const kind = comment.raw.kind;
  let content: Bytes | null;
  if (kind === TokenKind.Block) {
    const to = Math.max(text.length - 2, 0);
    content = 2 <= to && to <= text.length ? cut(text, 2, to) : null;
  } else {
    content = 2 <= text.length ? cut(text, 2) : null;
  }
  const content2 = content ?? NOTHING;
  if (isUtf8(content2)) {
    const content = latin1(content2);
    return bytesNear(trimmedText(content));
  }
  return trimAscii(content2);
}

/** True if `value` is `eslint-` or `oxlint-`, then `directive`, a space, and text that starts with one of `ruleNames`. */
function matchesDirective(value: Bytes, directive: string, ruleNames: Lasting<string[]>): boolean {
  const rest = stripPrefix(value, "eslint-") ?? stripPrefix(value, "oxlint-");
  const bytes = rest !== null ? stripPrefix(rest, directive) : null;
  const rest2 = bytes !== null ? stripPrefix(bytes, " ") : null;
  return rest2 !== null && ruleNames.some(x => startsWithText(rest2, x));
}

function matchesEslintDisableNextLine(value: Bytes, ruleNames: Lasting<string[]>): boolean {
  return matchesDirective(value, "disable-next-line", ruleNames);
}

function matchesEslintDisable(value: Bytes, ruleNames: Lasting<string[]>): boolean {
  return matchesDirective(value, "disable", ruleNames);
}

/**
 * The compiler's `findProgramSuppressions`. There, a range counts as complete as soon as it has a disable comment and
 * a source, which is already true in the loop iteration that finds the `eslint-disable`. So no `eslint-enable` ever
 * ends a range, and no state carries over from one comment to the next.
 */
export function findProgramSuppressions(file: File, ruleNames: Lasting<string[]>): ProgramSuppressions {
  const suppressions = new ProgramSuppressions(new Vec<SuppressionRange>(), new Vec<SuppressionRange>());
  const iterator = pinned(comments(file));
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    if (comment.raw.kind === TokenKind.Shebang) continue;
    const value = commentValue(comment);
    if (matchesEslintDisableNextLine(value, ruleNames)) suppressions.nextLine.push(new SuppressionRange(comment, comment));
    else if (matchesEslintDisable(value, ruleNames)) suppressions.block.push(new SuppressionRange(comment, null));
  }
  return suppressions;
}

/** The compiler's `suppressionsToCompilerError`. oxc keeps the texts but not the suggestion. */
export function suppressionsToDiagnostics(suppressions: Lasting<SuppressionRange[]>): Records<Finding> {
  const all = pinned(new Records<Finding>());
  all.reserve(suppressions.length);
  for (const suppression of suppressions) {
    const comment = suppression.disableComment;
    all.push(
      new Finding(
        ErrorCategory.Suppression,
        /* reason */ "React Compiler has skipped optimizing this component because one or more React ESLint rules were disabled",
        /* description */ `React Compiler only works when your components follow all the rules of React, disabling them may result in unexpected or incorrect behavior. Found suppression \`${asUtf8(commentValue(comment))}\``,
        vecOf([{ kind: DetailKind.Error, span: comment.span(), message: "Found React rule suppression" }]),
        /* suggestions */ vecOf<Suggestion>([
          new Suggestion(
            CompilerSuggestionOperation.Remove,
            /* range */ comment.span(),
            /* description */ "Remove the ESLint suppression and address the React error",
            /* text */ null,
          ),
        ]),
        /* isErrorDetail */ false,
        /* functionSpan */ null,
      ),
    );
  }
  return all.moved();
}

/** True if one of the matches of `/\$FlowFixMe\[([^\]]*)\]/g` is for one of the two rules. */
function hasFlowSuppression(comment: Bytes): boolean {
  for (;;) {
    const start = indexOf(comment, START);
    if (start === null) break;
    const from = start + START.length;
    const code = from <= comment.length ? cut(comment, from) : NOTHING;
    const end = indexOfCharUsize(code, ch("]"));
    if (end === null) return false;
    if (end <= code.length && (isText(cut(code, 0, end), "react-rule-hook") || isText(cut(code, 0, end), "react-rule-unsafe-ref")))
      return true;
    const from2 = end + 1;
    comment = from2 <= code.length ? cut(code, from2) : NOTHING;
  }
  return false;
}

const START: Bytes = bytesOf("$FlowFixMe[");

/**
 * The plugin's `getFlowSuppressions` and `hasFlowSuppression`. A diagnostic isn't reported if it starts on the line
 * after the end of a comment with `$FlowFixMe[react-rule-hook]` or `$FlowFixMe[react-rule-unsafe-ref]`. This applies
 * to every file, Flow or not.
 */
export function removeFlowSuppressed(file: File, diagnostics: Pinned<Records<Finding>>): void {
  if (diagnostics.length === 0 || !contains(file.hir.text, letters("$FlowFixMe[react-rule-"))) return;
  // In file order, so it's sorted.
  const iterator = pinned(comments(file));
  const lines = pinned(new Vec<u32>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!hasFlowSuppression(next.text())) continue;
    lines.push(lineOf(file, next.raw.end));
  }
  diagnostics.retain(diagnostic => {
    // The compiler's `primaryLocation()`
    const details = diagnostic.details.all();
    let first: Span | null | undefined = undefined;
    for (const detail of details) {
      const span = detail.kind === DetailKind.Error ? detail.span : undefined;
      if (span !== undefined) {
        first = span;
        break;
      }
    }
    const span = first !== undefined ? first : null;
    if (span === null) return true;
    const lineBefore = Math.max(lineOf(file, span.start) - 1, 0);
    return searchBy(lines.all(), x => orderOf(x, lineBefore)) instanceof ThrownUsize;
  });
}
