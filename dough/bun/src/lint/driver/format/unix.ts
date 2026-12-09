"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { NOTHING, cut } from "../../../../rust/bytes.ts";
import { serialIn } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, i64, letters } from "dough";
import { itoa } from "../../../bun-core/fmt.ts";
import { OfUsize } from "../../../common/manuals.ts";
import { Severity } from "../../context.ts";
import type { Meta } from "./index.ts";
import { Source } from "./info.ts";
import { isError as oxlintIsError, oxlintCode } from "./oxlint.ts";
import type { FileResult } from "../results.ts";
import { type LintMessage, RuleIdKind, ruleIdWriteTo } from "../../linter/message.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";

/** `:1:2: ` */
function writePosition(out: Pinned<Buf>, line: i64, column: i64): void {
  "use inline";
  out.push(ch(":"));
  out.add(itoa(line));
  out.push(ch(":"));
  out.add(itoa(column));
  out.addShort(0x203an, 2);
}

export function write(out: Pinned<Buf>, results: Lasting<FileResult[]>): void {
  let total: usize = 0;
  for (const result of results) {
    total += result.messages.length;
    for (const message of result.messages.all()) {
      out.add(result.path.bytes());
      const line = message.line | 0;
      const column = message.column | 0;
      writePosition(out, i64(line), i64(column));
      out.add(message.message.bytes());
      const isError = message.isFatal || message.severity === Severity.Error;
      if (isError) out.addShort(0x726f7272455b20n, 7);
      else out.addText(" [Warning");
      const id = message.ruleId;
      if (id !== null) {
        out.push(ch("/"));
        ruleIdWriteTo(id, out);
      }
      out.addShort(0xa5dn, 2);
    }
  }
  if (total > 0) {
    out.push(10);
    out.addDigits(total);
    out.addShort(0x6d656c626f727020n, 8);
    out.addText(total === 1 ? "" : "s");
  }
}

/** Writes ` [Warning/eslint(no-debugger)]` and the newline. */
function writeEnd(out: Pinned<Buf>, message: Pinned<LintMessage>): void {
  out.add(oxlintIsError(message) ? letters(" [Error") : letters(" [Warning"));
  const code = oxlintCode(message);
  if (code !== null) {
    out.push(ch("/"));
    out.add(code.bytes());
  }
  out.addShort(0xa5dn, 2);
}

/** Caches `writeEnd`'s output per built-in rule and severity. */
class Ends implements Value {
  constructor(
    /** All the cached outputs, concatenated. */
    readonly text: Inline<Pinned<Buf>>,
    /**
     * Keyed by the address of the rule's `Meta`, plus 1 for an error. The value is the output's start and end in
     * `text`.
     */
    readonly ranges: Inline<Pinned<HashMap<usize, [u32, u32], typeof OfUsize>>>,
  ) {}

  static default(): Ends {
    "use inline";
    return new Ends(new Buf(), HashMap.default2(OfUsize));
  }

  write(this: Pinned<Ends>, out: Pinned<Buf>, message: Pinned<LintMessage>): void {
    const ruleId = message.ruleId;
    if (!(ruleId !== null && ruleId.kind === RuleIdKind.Known)) {
      writeEnd(out, message);
      return;
    }
    const meta = ruleId.value;
    const key = serialIn(meta.serial) + bitOf(oxlintIsError(message));
    const finish = this.ranges.find(key);
    let start: u32;
    let end: u32;
    if (finish !== null) {
      const range = this.ranges.rows.values.room[finish];
      start = range[0];
      end = range[1];
    } else {
      const start2 = this.text.length >>> 0;
      writeEnd(this.text, message);
      const range = this.text.length >>> 0;
      this.ranges.insert(key, [start2, range]);
      start = start2;
      end = range;
    }
    out.add(start <= end && end <= this.text.length ? cut(this.text.room, start, end) : NOTHING);
  }
}

/** Includes the final newline. */
export function writeAsOxlint(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  const ends = pinned(Ends.default());
  let total: usize = 0;
  for (const result of results) {
    if (result.messages.length === 0) continue;
    const source = Source.new(result, meta);
    total += result.messages.length;
    for (const message of result.messages.all()) {
      const start = source.start(message);
      out.add(source.name.bytes());
      writePosition(out, i64(start.line), i64(start.column));
      out.add(message.message.bytes());
      ends.write(out, message);
    }
  }
  if (total > 0) {
    out.push(10);
    out.addDigits(total);
    out.addShort(0x6d656c626f727020n, 8);
    out.addText(total === 1 ? "" : "s");
    out.push(10);
  }
}
