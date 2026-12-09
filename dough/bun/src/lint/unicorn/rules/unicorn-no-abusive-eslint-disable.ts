"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiGraphic, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, isSomeAnd } from "../../../../rust/core.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { isWhitespaceChar } from "../../../../rust/texts.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, subarray } from "dough";
import { slice } from "../../../ahead.ts";
import { immutableCountChar } from "../../../bun-core/string/immutable.ts";
import { trimUnicodeWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../../bun-core/string/immutable/wtf8-text.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf } from "../../source.ts";
import { Position } from "../../span.ts";
import { TokenKind, comments } from "../../tokens/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows `oxlint-disable` or `eslint-disable` comments without specifying rules. */
export class NoAbusiveEslintDisable implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-abusive-eslint-disable", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoAbusiveEslintDisable {
    return new NoAbusiveEslintDisable();
  }

  start(file: File): true | null {
    return comments(file).sizeHint()[0] !== 0 ? true : null;
  }

  finish(cx: Pinned<Cx<NoAbusiveEslintDisable>>): void {
    const iterator = pinned(comments(cx.base.file));
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (comment.raw.kind === TokenKind.Shebang) continue;
      const commentSpan = comment.commentValueSpan();
      const text = slice(cx.base.file, commentSpan);
      // Fast path: the comment starts with the `*` of `/**` or with some other word.
      if (text.length > 0) {
        const it = text[0];
        if (isAsciiGraphic(it) && !(it === 101 || it === 111)) continue;
      }
      const text2 = trimUnicodeWhitespaceStart(text);
      const rest2 = stripPrefix(text2, "eslint-disable");
      const rest3 = stripPrefix(text2, "oxlint-disable");
      let message: Message;
      let rest: Bytes;
      if (rest2 !== null) {
        message = ESLINT;
        rest = rest2;
      } else if (rest3 !== null) {
        message = OXLINT;
        rest = rest3;
      } else {
        continue;
      }
      const rest4 = stripPrefix(rest, "-next-line") ?? stripPrefix(rest, "-line") ?? rest;
      // `eslint-disablefoo` isn't a directive.
      if (rest4.length !== 0 && trimUnicodeWhitespaceStart(rest4).length === rest4.length) continue;
      let hasRule: boolean = false;
      let invalidRules: usize = 0;
      forEachRuleName(rest4, ruleName => {
        hasRule = true;
        const more = bitOf(!isValidRuleName(ruleName));
        invalidRules += more;
      });
      const count = hasRule ? invalidRules : 1;
      for (let i = 0; i < count; i++) {
        const report = pinned(cx.report(commentSpan, message));
        let reportLives = true;
        try {
          // ESLint's disable comments would silence a report at the comment itself. Report at column -1 instead,
          // like eslint-plugin-unicorn does.
          if (!cx.base.file.language.isOxlint) {
            const line = lineOf(cx.base.file, commentSpan.start);
            reportLives = false;
            report.startAt(new Position(line, 0xffffffff)).drop();
          }
        } finally {
          if (reportLives) report.drop();
        }
      }
    }
  }
}

const ESLINT: Message = Message.new("", "Unexpected `eslint-disable` comment that does not specify any rules to disable.");
const OXLINT: Message = Message.new("", "Unexpected `oxlint-disable` comment that does not specify any rules to disable.");

/** `collect_rule_names`: the names in `a, b c -- why`. */
function forEachRuleName(text: Bytes, emitRule: (a: Bytes) => void): void {
  const ruleEnd = text.length;
  let ruleStart: usize | null = null;
  let ruleEnd2: usize = ruleEnd;
  let iterator = wtf8Codepoints(text);
  const all = pinned(new Vec<[usize, u32]>());
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    all.push(result);
  }
  let chars = all.all();
  let previous: u32 | null = null;
  for (;;) {
    const left = chars;
    if (left.length > 0) chars = subarray(left, 1);
    if (left.length === 0) break;
    const index = left[0][0];
    const ch_ = left[0][1];
    // `--`, or `-` between whitespace, starts the description.
    let isDescriptionStart = ch_ === 45;
    if (isDescriptionStart) {
      if (chars.length > 0) {
        const c = chars[0][1];
        isDescriptionStart = c === 45;
        if (!isDescriptionStart) {
          isDescriptionStart =
            previous !== null &&
            isSomeAnd(fromU32(previous), fromU322 => isWhitespaceChar(fromU322)) &&
            isSomeAnd(fromU32(c), fromU322 => isWhitespaceChar(fromU322));
        }
      } else {
        isDescriptionStart = false;
      }
    }
    if (isDescriptionStart) {
      ruleEnd2 = index;
      break;
    }
    if (ch_ === 44 || isSomeAnd(fromU32(ch_), fromU322 => isWhitespaceChar(fromU322))) {
      const start = ruleStart;
      ruleStart = null;
      if (start !== null) emitRule(start <= index && index <= text.length ? cut(text, start, index) : NOTHING);
    } else if (ruleStart === null) {
      ruleStart = index;
    }
    previous = ch_;
  }
  if (ruleStart !== null) emitRule(ruleStart <= ruleEnd2 && ruleEnd2 <= text.length ? cut(text, ruleStart, ruleEnd2) : NOTHING);
}

/** `rule`, `plugin/rule`, `@scope/rule`, `@scope/plugin/rule` */
function isValidRuleName(ruleName: Bytes): boolean {
  "use inline";
  const segmentCount = immutableCountChar(ruleName, ch("/")) + 1;
  if (startsWithText(ruleName, "@")) return segmentCount === 2 || segmentCount === 3;
  return segmentCount <= 2;
}
