"use on demand";
"use among threads";
import { stripSuffixBytes, utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, endsWithText, isText } from "../../../../rust/bytes.ts";
import { stripPrefixOfText } from "../../../../rust/formatting.ts";
import { isCharBoundary } from "../../../../rust/texts.ts";
import { ch, letters } from "dough";
import { immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import type { Cx } from "../../context.ts";
import { isFor, meta } from "../jest.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { rustRegex } from "../../oxlint/regex-flags.ts";
import { fileName } from "../../paths.ts";
import type { Regex } from "../../regex/index.ts";
import { Kind, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule triggers an error when a file is considered a test file, but its name does not match an expected filename format. */
export class ConsistentTestFilename<RUNNER extends Exact<number>> implements Value {
  constructor(
    /** Defaults to `.*\.(test|spec)\.[tj]sx?$`. */
    readonly allTestPattern: Matcher,
    /** Defaults to `.*\.test\.[tj]sx?$`. */
    readonly pattern: Matcher,
    /** The pattern's source, shown in `help`. */
    readonly patternSource: string,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "consistent-test-filename", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): ConsistentTestFilename<RUNNER> {
    const config = optionsObject(options, 0);
    const pattern = matcherPattern(objectStr(config, "allTestPattern"));
    const matcher = matcherPattern(objectStr(config, "pattern"));
    const configStr = objectStr(config, "pattern");
    return new ConsistentTestFilename<RUNNER>(
      pattern,
      /* pattern */ matcher,
      /* patternSource */ configStr !== null ? sourceOf(configStr) : ".*\\.test\\.[tj]sx?$",
      runner,
    );
  }

  start(file: File): true | null {
    const path = file.path;
    const matcher = this.allTestPattern;
    const isDefault = (given: Bytes): boolean => true;
    let holds: boolean;
    if (matcher.kind === MatcherKind.Default) {
      const fileKind = testFileKind(path);
      holds = fileKind !== null && isDefault(fileKind);
    } else {
      const pattern = matcher.value;
      holds = pattern !== null && pattern.test(path);
    }
    let holds2 = holds;
    if (holds2) {
      const matcher = this.pattern;
      const isDefault = (kind: Bytes): boolean => isText(kind, "test");
      let holds: boolean;
      if (matcher.kind === MatcherKind.Default) {
        const fileKind = testFileKind(path);
        holds = fileKind !== null && isDefault(fileKind);
      } else {
        const pattern = matcher.value;
        holds = pattern !== null && pattern.test(path);
      }
      holds2 = !holds;
    }
    return (holds2 && isFor(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<ConsistentTestFilename<RUNNER>>>): void {
    const name = fileName(cx.base.file.path);
    cx.reportFile(CONSISTENT_TEST_FILENAME).data("file_path", name).data("pattern", this.patternSource).drop();
  }
}

const enum MatcherKind {
  Default,
  /** The configured pattern, or `null` if it isn't a valid regex. */
  Pattern,
}
type Matcher = { readonly kind: MatcherKind.Default } | { readonly kind: MatcherKind.Pattern; readonly value: Pinned<Regex> | null };

const CONSISTENT_TEST_FILENAME: Message = Message.new(
  "",
  "The file {{file_path}} is a test file, but its name does not match the expected pattern.",
);

/** Returns the `pattern` in `/pattern/flags`. The flags are ignored. */
function sourceOf(pattern: string): string {
  const rest = stripPrefixOfText(pattern, utf8Of(ch("/")));
  let literal: string | null;
  if (rest !== null) {
    const f = (it: string): string | null => {
      const lastIndex = immutableLastIndexOfChar(bytesNear(it), ch("/"));
      if (lastIndex === null) return null;
      return 0 <= lastIndex && isCharBoundary(it, 0) && isCharBoundary(it, lastIndex) ? it.slice(0, lastIndex) : null;
    };
    literal = f(rest);
  } else {
    literal = null;
  }
  return literal ?? pattern;
}

function matcherPattern(configured: string | null): Matcher {
  "use inline";
  if (configured !== null) return { kind: MatcherKind.Pattern, value: rustRegex(sourceOf(configured), false) ?? null };
  return { kind: MatcherKind.Default };
}

/** Returns `test` or `spec` if the path matches `\.(test|spec)\.[tj]sx?$`. */
function testFileKind(path: Bytes): Bytes | null {
  let found: Bytes | null = null;
  for (const item of [letters(".ts"), letters(".tsx"), letters(".js"), letters(".jsx")] as const) {
    const rest = stripSuffixBytes(path, item);
    if (rest !== null) {
      found = rest;
      break;
    }
  }
  if (found === null) return null;
  let bytes: Bytes | null = null;
  for (const item of [letters("test"), letters("spec")] as const) {
    const suffixBytes = stripSuffixBytes(found, item);
    if (suffixBytes !== null && endsWithText(suffixBytes, ".")) {
      bytes = item;
      break;
    }
  }
  return bytes;
}
