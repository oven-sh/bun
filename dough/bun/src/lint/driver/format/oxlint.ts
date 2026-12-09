"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isText } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { isAscii } from "../../../../rust/highway.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, letters } from "dough";
import { firstNonAscii, withoutUtf8Bom } from "../../../bun-core/string/immutable.ts";
import { elementLengthUtf8IntoUtf16 } from "../../../bun-core/string/immutable/unicode.ts";
import { Severity } from "../../context.ts";
import { type LintMessage, type RuleId, RuleIdKind, ruleIdToVec } from "../../linter/message.ts";
import { parseRuleId } from "../../linter/registry.ts";
import { Plugin, pluginPrefix } from "../../rule.ts";
import type { LineStarts } from "../../source.ts";
import { type Json, JsonKind } from "../../../sema/json.ts";

/** The run statistics that oxlint prints. */
export class Run implements Value {
  constructor(
    readonly files: usize,
    /**
     * [`Config.oxlintNumberOfRules`](bun_lint::linter::Config::oxlint_number_of_rules). `null` if oxlint
     * doesn't print it, as with nested configs.
     */
    readonly rules: usize | null,
    readonly threads: usize,
    readonly seconds: number,
  ) {}
}

/** `eslint(no-debugger)`, `typescript(no-explicit-any)`, `TS(1038)` */
export function oxlintCode(message: Pinned<LintMessage>): Pinned<Buf> | null {
  const rule = message.ruleId;
  if (rule === null) {
    const details = message.details;
    const code = details !== null ? details.value.typescriptCode : null;
    return code !== null && code !== 0 ? Buf.ofText(`TS(${code})`) : null;
  }
  const id = pinned(ruleIdToVec(rule));
  const [plugin, name] = parseRuleId(id.bytes());
  return concat(scopeOf(rule, plugin), letters("("), name, letters(")"));
}

/** `scope` for `rule`'s prefix. A JavaScript plugin keeps its own name. */
export function scopeOf(rule: RuleId, prefix: Bytes): Bytes {
  "use inline";
  if (rule.kind === RuleIdKind.Js || rule.kind === RuleIdKind.Named) return prefix;
  return scope(prefix);
}

/** Returns oxlint's name, in a diagnostic, for the plugin whose rules have the prefix `prefix`. */
function scope(prefix: Bytes): Bytes {
  if (prefix.length === 0) return letters("eslint");
  if (isText(prefix, "@typescript-eslint")) return letters("typescript");
  if (prefix.length === 1 && prefix[0] === ch("n")) return letters("node");
  if (isText(prefix, "@next/next")) return letters("next");
  return prefix;
}

export function isError(message: Pinned<LintMessage>): boolean {
  "use inline";
  return message.isFatal || message.severity === Severity.Error;
}

/** Converts ESLint's lines and columns to byte offsets. */
export class Offsets implements Value {
  constructor(
    readonly text: Bytes,
    /** Where each line starts. */
    readonly lines: Inline<Pinned<LineStarts>>,
    /** Where the first line starts, which is after a byte order mark. */
    readonly start: usize,
    /** If true, every byte is one UTF-16 code unit. */
    readonly isAscii: boolean,
    /**
     * For valid UTF-8 that isn't ASCII, one entry per `Offsets.STEP` bytes: where the next character starts, and how
     * many UTF-16 code units come before it. Built the first time a column far into a line is looked up.
     */
    public marks: Pinned<Vec<[usize, usize]>> | null,
  ) {}

  /** `lines` has the start of each line. */
  static new(text: Bytes, lines: Pinned<LineStarts>): Offsets {
    "use inline";
    return new Offsets(
      text,
      lines.moved(),
      /* start */ text.length - withoutUtf8Bom(text).length,
      /* isAscii */ firstNonAscii(text) === null,
      /* marks */ null,
    );
  }

  getMarks(this: Pinned<Offsets>): Lasting<[usize, usize][]> {
    if (this.marks === null) {
      const marks = pinned(new Vec<[usize, usize]>());
      const text = this.text;
      if (!this.isAscii && isUtf8(text)) {
        let at: usize = 0;
        let units: usize = 0;
        const end = text.length;
        for (let step = 0; step < end; step += OFFSETS_STEP) {
          let count = 0;
          for (let i = step; i < text.length; i++) {
            if ((text[i] & 192) !== 128) break;
            count++;
          }
          const next = step + count;
          if (next < text.length) {
            const more = elementLengthUtf8IntoUtf16(cut(text, at, next));
            units += more;
            at = next;
            marks.push([at, units]);
          }
        }
      }
      this.marks = marks as Pinned<Vec<[usize, usize]>> | null;
    }
    return this.marks!.all();
  }

  /**
   * Advances from `at`, which has `units` code units before it, to the first character start with at least
   * `targetUnits` before it.
   */
  forward(this: Pinned<Offsets>, given: [usize, usize], targetUnits: usize): usize {
    let at: usize = given[0];
    let units: usize = given[1];
    while (units < targetUnits && at < this.text.length) {
      // Skip a run of ASCII in one step.
      const most = Math.min(at + (targetUnits - units), this.text.length);
      const ascii = firstNonAscii(cut(this.text, at, most));
      if (ascii === null) return most;
      at += ascii;
      units += ascii;
      const sizes2 = sizes(this.text[at]);
      const { bytes, inUtf16 } = sizes2;
      at += bytes;
      units += inUtf16;
    }
    return Math.min(at, this.text.length);
  }

  /**
   * Takes a 1-based line and a 1-based column in UTF-16 code units. Returns the byte offset and the 1-based column
   * in bytes.
   */
  at(this: Pinned<Offsets>, line: u32, column: u32): [usize, usize] {
    const start = line === 0 || line === 1 ? this.start : (this.lines.startOf(line) ?? this.text.length);
    const afterStart = Math.max(column - 1, 0);
    const inBytes = Math.min(start + afterStart, this.text.length);
    let at2: usize;
    if (this.isAscii) {
      at2 = inBytes;
    } else if (afterStart <= OFFSETS_STEP) {
      // Count from the start of the line. The marks are only for long lines.
      if (isAscii(cut(this.text, start, inBytes))) at2 = inBytes;
      else at2 = this.forward([start, 0], afterStart);
    } else {
      const all = this.getMarks();
      const at3 = Math.trunc(start / OFFSETS_STEP);
      let x: [usize, usize] | null;
      if (at3 < all.length && all[at3][0] <= start) {
        x = all[at3];
      } else {
        const f = (): [usize, usize] | null => {
          // A mark is past the start of its step if a character straddles that boundary.
          const marks = this.getMarks();
          const x = Math.trunc(start / OFFSETS_STEP);
          if (x < 1) return null;
          const at2 = x - 1;
          return at2 < marks.length ? marks[at2] : null;
        };
        x = f();
      }
      if (x !== null) {
        const before = x;
        const from = before[0];
        const between = from <= start && start <= this.text.length ? cut(this.text, from, start) : NOTHING;
        const unitsBeforeLine = before[1] + elementLengthUtf8IntoUtf16(between);
        const targetUnits = unitsBeforeLine + afterStart;
        const marks = this.getMarks();
        const later = partitionPoint(marks, 0, marks.length, it => it[1] <= targetUnits);
        const x2: [usize, usize] = later >= 1 ? this.getMarks()[later - 1] : [start, unitsBeforeLine];
        const [x3, x4] = x2;
        at2 = this.forward((orderOf(start, x3) || orderOf(unitsBeforeLine, x4)) < 0 ? x2 : [start, unitsBeforeLine], targetUnits);
      } else {
        at2 = this.forward([start, 0], afterStart);
      }
    }
    return [at2, at2 - start + 1];
  }
}

/** A character's length. */
class Sizes implements Value {
  constructor(
    readonly bytes: usize,
    readonly inUtf16: usize,
  ) {}
}

/** Returns the sizes of the character that starts with the byte `first`. */
function sizes(first: u8): Sizes {
  let bytes: usize;
  let inUtf16: usize;
  if (first >= 240) {
    bytes = 4;
    inUtf16 = 2;
  } else if (first >= 224) {
    bytes = 3;
    inUtf16 = 1;
  } else if (first >= 192) {
    bytes = 2;
    inUtf16 = 1;
  } else {
    bytes = 1;
    inUtf16 = 1;
  }
  return new Sizes(bytes, inUtf16);
}

const OFFSETS_STEP: usize = 0x400;

export function oxlintNumber(value: usize): Json {
  return { kind: JsonKind.Number, value: value };
}

/** Returns the oxlint plugin that has the rules with the prefix `prefix`. */
export function plugin(prefix: Bytes): Bytes {
  if (isText(prefix, "react-hooks")) return letters("react");
  if (isText(prefix, "react-perf")) return letters("react_perf");
  if (isText(prefix, "jsx-a11y")) return letters("jsx_a11y");
  if (isText(prefix, "@next/next")) return letters("nextjs");
  return scope(prefix);
}

/** Returns oxlint's docs page for a rule. `null` for Bun's own rules. */
export function docsPage(of: Plugin, name: Bytes): Pinned<Buf> | null {
  const page = plugin(bytesNear(pluginPrefix(of)));
  if (!(of === Plugin.Bun || of === Plugin.BunTest)) {
    const all = pinned(new Buf());
    for (const item of [letters("https://oxc.rs/docs/guide/usage/linter/rules/"), page, letters("/"), name, letters(".html")] as const) {
      all.add(item);
    }
    return all;
  }
  return null;
}
