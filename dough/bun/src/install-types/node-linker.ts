"use on demand";
"use among threads";
import { wyhash11 } from "../../hash/wyhash.ts";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isText } from "../../rust/bytes.ts";
import { defined } from "../../rust/pointers.ts";
import { Searcher } from "../../rust/texts.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import type { EArray, EString } from "../ast/e.ts";
import { DataKind, type Expr } from "../ast/expr.ts";
import { AddErrorOptions, type Log, type Source } from "../ast/index.ts";
import { storeRefAsPtr } from "../ast/nodes.ts";
import { trim } from "../bun-alloc/index.ts";
import { escapeRegExpForPackageNameMatching } from "../bun-core/string/escape-reg-exp.ts";
import { WHITESPACE_CHARS, startsWithChar } from "../bun-core/string/immutable.ts";
import { type CoreString, stringViewBorrowUtf8 } from "../bun-core/string/index.ts";
import { regularExpressionInit, regularExpressionMatches } from "../model/yarr.ts";
import { Flags } from "../yarr/index.ts";

export const enum NodeLinker {
  Auto,
  Hoisted,
  Isolated,
}

export function nodeLinkerFromStr(input: Bytes): NodeLinker | null {
  "use inline";
  if (isText(input, "hoisted")) return NodeLinker.Hoisted;
  if (isText(input, "isolated")) return NodeLinker.Isolated;
  return null;
}

export const REGISTRY_DEFAULT_URL: string = "https://registry.npmjs.org/";

/**
 * `bun.Wyhash11.hash(0, strings.withoutTrailingSlash(defaultUrl))`
 * — i.e. hash of `b"https://registry.npmjs.org"` (no trailing `/`).
 */
export function registryDefaultUrlHash(): u64 {
  "use inline";
  // strings.withoutTrailingSlash strips exactly one trailing '/'.
  return wyhash11(0n, bytesNear(REGISTRY_DEFAULT_URL.slice(0, REGISTRY_DEFAULT_URL.length - 1)));
}

/**
 * A package-name pattern, compiled on first use.
 *
 * Matchers are built while bunfig.toml / .npmrc load, before the command
 * initializes JSC. Compiling initializes JSC, and the first
 * `jsc::initialize` of the process fixes JSC's options, so compiling here
 * would drop the options the command passes later (`bun -p` needs eval mode
 * to keep the script's completion value, `bun test --isolate` its JIT
 * thresholds). Only the install linker matches, so compiling there leaves
 * the first call to the command.
 */
class RegularExpression implements Value {
  constructor(
    /** The anchored pattern built by `createMatcher`. */
    public source: Bytes,
    /**
     * `null` if the pattern failed to compile; it then never matches. The
     * escaping in `createMatcher` leaves Yarr's pattern size limit as the
     * only way to fail.
     */
    public compiled: Searcher | null | undefined,
  ) {}

  matches(this: Pinned<RegularExpression>, input: CoreString): boolean {
    if (this.compiled === undefined) {
      const pattern = stringViewBorrowUtf8(this.source);
      this.compiled = regularExpressionInit(pattern, Flags.None);
    }
    const compiled = defined(this.compiled);
    return compiled !== null && regularExpressionMatches(compiled, input);
  }
}

export class PnpmMatcher implements Value {
  constructor(
    readonly matchers: Lasting<Matcher[]>,
    readonly behavior: Behavior,
  ) {}

  static fromExpr(expr: Expr, log: Log, source: Pinned<Source>): PnpmMatcher {
    // Scratch arena for `E.String.slice` / `asStringCloned`.
    // Freed on return; `createMatcher` copies the patterns before then.
    const matchers = pinned(new Vec<Matcher>());
    let hasInclude: boolean = false;
    let hasExclude: boolean = false;
    const data = expr.data;
    if (data.kind === DataKind.EString) {
      const s = data.value;
      const matcher = createMatcher(storeRefAsPtr<Pinned<EString>>(s)!.slice());
      hasInclude = hasInclude || !matcher.isExclude;
      hasExclude = hasExclude || matcher.isExclude;
      matchers.push(matcher);
    } else if (data.kind === DataKind.EArray) {
      const patterns = data.value;
      for (const patternExpr of storeRefAsPtr<EArray>(patterns)!.slice()) {
        const pattern = patternExpr.asStringCloned();
        if (pattern !== null) {
          const matcher = createMatcher(pattern);
          hasInclude = hasInclude || !matcher.isExclude;
          hasExclude = hasExclude || matcher.isExclude;
          matchers.push(matcher);
        } else {
          log.addErrorOpts(
            letters("Expected a string"),
            new AddErrorOptions(source, patternExpr.loc, /* len */ 0, /* redactSensitiveInformation */ true),
          );
          throw new ThrownFromExprError(FromExprError.UnexpectedExpr);
        }
      }
    } else {
      log.addErrorOpts(
        letters("Expected a string or an array of strings"),
        new AddErrorOptions(source, expr.loc, /* len */ 0, /* redactSensitiveInformation */ true),
      );
      throw new ThrownFromExprError(FromExprError.UnexpectedExpr);
    }
    const behavior = !hasInclude
      ? Behavior.AllMatchersExclude
      : !hasExclude
        ? Behavior.AllMatchersInclude
        : Behavior.HasExcludeAndIncludeMatchers;
    return new PnpmMatcher(matchers.all(), behavior);
  }

  isMatch(name: Bytes): boolean {
    if (this.matchers.length === 0) return false;
    // Package names are ASCII, so
    // `borrow_utf8` is a zero-copy borrow for the regex match.
    const nameStr = stringViewBorrowUtf8(name);
    switch (this.behavior) {
      case Behavior.AllMatchersInclude:
        for (const matcher of this.matchers) {
          const pattern = matcher.pattern;
          if (pattern.kind === PatternKind.MatchAll) return true;
          const regex = pattern.value;
          if (regex.matches(nameStr)) return true;
        }
        return false;
      case Behavior.AllMatchersExclude:
        for (const matcher of this.matchers) {
          const pattern = matcher.pattern;
          if (pattern.kind === PatternKind.MatchAll) return false;
          const regex = pattern.value;
          if (regex.matches(nameStr)) return false;
        }
        return true;
      default: {
        let matches: boolean = false;
        for (const matcher of this.matchers) {
          const pattern = matcher.pattern;
          if (pattern.kind === PatternKind.MatchAll) {
            matches = !matcher.isExclude;
          } else {
            const regex = pattern.value;
            if (regex.matches(nameStr)) matches = !matcher.isExclude;
          }
        }
        return matches;
      }
    }
  }
}

export class Matcher implements Value {
  constructor(
    readonly pattern: Pattern,
    readonly isExclude: boolean,
  ) {}
}

const enum PatternKind {
  MatchAll,
  Regex,
}
type Pattern = { readonly kind: PatternKind.MatchAll } | { readonly kind: PatternKind.Regex; readonly value: Pinned<RegularExpression> };

export const enum Behavior {
  AllMatchersInclude,
  AllMatchersExclude,
  HasExcludeAndIncludeMatchers,
}

export const enum FromExprError {
  OutOfMemory,
  UnexpectedExpr,
}

export function createMatcher(raw: Bytes): Matcher {
  let trimmed = trim(raw, WHITESPACE_CHARS);
  let isExclude: boolean = false;
  if (startsWithChar(trimmed, ch("!"))) {
    isExclude = true;
    trimmed = cut(trimmed, 1);
  }
  if (isText(trimmed, "*")) return new Matcher({ kind: PatternKind.MatchAll }, isExclude);
  // `escape_reg_exp_*` writes through `io::Write` for `Vec<u8>`, which is
  // infallible.
  const source = pinned(new Buf(trimmed.length + 2));
  source.push(ch("^"));
  escapeRegExpForPackageNameMatching(trimmed, source);
  source.push(ch("$"));
  return new Matcher({ kind: PatternKind.Regex, value: new RegularExpression(source.bytes(), undefined) }, isExclude);
}

export class ThrownFromExprError {
  constructor(readonly error: FromExprError) {}
}
