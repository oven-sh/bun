"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { jsonStringify } from "../../../bun-core/string/index.ts";
import { Severity } from "../../context.ts";
import { writeUsed } from "../deprecated.ts";
import type { Meta } from "./index.ts";
import type { FileResult } from "../results.ts";
import { type LintMessage, RuleIdKind, Utf16Offsets, ruleIdToVec } from "../../linter/message.ts";
import { toNative } from "../../paths.ts";
import { Fixable, Kind } from "../../rule.ts";
import { GuardedBy } from "../../../threading/guarded.ts";

function writeMessages(out: Pinned<Buf>, messages: Lasting<Pinned<LintMessage>[]>, text: Bytes): void {
  const offsets = pinned(Utf16Offsets.new(text));
  out.push(ch("["));
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if (i > 0) out.push(ch(","));
    message.writeJson(out, offsets);
  }
  out.push(ch("]"));
}

function writeResult(out: Pinned<Buf>, result: Pinned<FileResult>): void {
  out.addText('{"filePath":');
  jsonStringify(result.path.bytes(), out);
  const counts = pinned(result.counts.copy());
  const linted = result.linted;
  if (linted === null) {
    out.addText(',"messages":[');
    const all = result.messages.all();
    for (let i = 0; i < all.length; i++) {
      const message = all[i];
      if (i > 0) out.push(ch(","));
      const severity = message.severity === Severity.Error ? 2 : 1;
      out.addText('{"ruleId":null,"fatal":false,"severity":');
      out.addText(String(severity));
      out.addText(',"message":');
      jsonStringify(message.message.bytes(), out);
      out.push(ch("}"));
    }
    out.addText('],"suppressedMessages":[],"errorCount":');
    out.addDigits(counts.errors);
    out.addText(',"warningCount":');
    out.addDigits(counts.warnings);
    out.addText(',"fatalErrorCount":');
    out.addDigits(counts.fatalErrors);
    out.addText(',"fixableErrorCount":');
    out.addDigits(counts.fixableErrors);
    out.addText(',"fixableWarningCount":');
    out.addDigits(counts.fixableWarnings);
  } else {
    const text2 = result.text;
    const text = text2 !== null ? text2.bytes() : NOTHING;
    out.addText(',"messages":');
    writeMessages(out, result.messages.all(), text);
    out.addText(',"suppressedMessages":');
    writeMessages(out, result.suppressed.all(), text);
    out.addText(',"errorCount":');
    out.addDigits(counts.errors);
    out.addText(',"fatalErrorCount":');
    out.addDigits(counts.fatalErrors);
    out.addText(',"warningCount":');
    out.addDigits(counts.warnings);
    out.addText(',"fixableErrorCount":');
    out.addDigits(counts.fixableErrors);
    out.addText(',"fixableWarningCount":');
    out.addDigits(counts.fixableWarnings);
    if (result.isFixed) {
      out.addText(',"output":');
      jsonStringify(result.textToWrite() ?? NOTHING, out);
    } else if (linted.hasSource) {
      out.addText(',"source":');
      jsonStringify(text, out);
    }
  }
  out.addText(',"usedDeprecatedRules":');
  const deprecated = result.deprecated;
  if (deprecated !== null) {
    out.add(deprecated.bytes());
  } else {
    const linted = result.linted;
    writeUsed(out, linted !== null ? linted.config : null);
  }
  out.push(ch("}"));
}

export function writeResults(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  // The output includes the text of every file with a problem, so it's built on all threads.
  const all = pinned(new Vec<Pinned<Buf>>());
  all.reserve(results.length);
  for (const result of results) all.push(new Buf());
  const pieces = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(all);
  meta.pool.forEach(results.length, 8, index => {
    const piece = pinned(new Buf());
    writeResult(piece, results[index]);
    using made = pieces.lock();
    made.unsynchronizedValue.room[index].become(piece);
  });
  const pieces2 = pieces.getMut();
  const bufs = pieces2.all();
  let sum: usize = 0;
  for (const buf of bufs) sum += buf.length + 1;
  out.reserve(sum + 2);
  out.push(ch("["));
  const bufs2 = pieces2.all();
  for (let i = 0; i < bufs2.length; i++) {
    const piece = bufs2[i];
    if (i > 0) out.push(ch(","));
    out.add(piece.bytes());
  }
  out.push(ch("]"));
}

/** `rulesMeta` holds what's known here about the `meta` of each reported rule. */
export function writeWithMetadata(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  out.addText('{"results":');
  writeResults(out, results, meta);
  out.addText(',"metadata":{');
  const color = meta.colorOption;
  if (color !== null) {
    out.addShort(0x3a22726f6c6f6322n, 8);
    out.addText(String(color));
    out.push(44);
  }
  const maxWarningsExceeded = meta.maxWarningsExceeded;
  if (maxWarningsExceeded !== null) {
    const [max, found] = maxWarningsExceeded;
    out.addText('"maxWarningsExceeded":{"maxWarnings":');
    out.addText(String(max));
    out.addText(',"foundWarnings":');
    out.addDigits(found);
    out.addShort(0x2c7dn, 2);
  }
  out.addShort(0x3a2264776322n, 6);
  jsonStringify(toNative(Buf.of(meta.cwd)).bytes(), out);
  out.addText(',"rulesMeta":{');
  const seen = pinned(new Vec<Pinned<Buf>>());
  for (const result of results) {
    const all = result.messages.all();
    const lintMessages = result.suppressed.all();
    const count = all.length;
    const count2 = count + lintMessages.length;
    for (let i = 0; i < count2; i++) {
      const message = i < count ? all[i] : lintMessages[i - count];
      const id = message.ruleId;
      if (!(id !== null && (id.kind === RuleIdKind.Known || id.kind === RuleIdKind.Named))) continue;
      const rule = id.kind === RuleIdKind.Known ? id.value : id.kind === RuleIdKind.Named ? id.first : unreachable();
      const id2 = pinned(ruleIdToVec(id));
      if (seen.all().some(other => isSame(other.bytes(), id2.bytes()))) continue;
      if (seen.length !== 0) out.push(ch(","));
      jsonStringify(id2.bytes(), out);
      out.addShort(0x7b3an, 2);
      const start = out.length;
      const kind = rule.kind;
      let bytes: Bytes;
      switch (kind) {
        case Kind.Problem:
          bytes = letters(',"type":"problem"');
          break;
        case Kind.Suggestion:
          bytes = letters(',"type":"suggestion"');
          break;
        case Kind.Layout:
          bytes = letters(',"type":"layout"');
          break;
        default:
          bytes = NOTHING;
          break;
      }
      out.add(bytes);
      switch (rule.fixable) {
        case Fixable.No:
          break;
        case Fixable.Code:
          out.addText(',"fixable":"code"');
          break;
        default:
          out.addText(',"fixable":"whitespace"');
          break;
      }
      if (rule.hasSuggestions) out.addText(',"hasSuggestions":true');
      if (rule.isDeprecated) out.addText(',"deprecated":true');
      // Remove the comma before the first entry.
      if (out.length > start) out.remove(start);
      out.push(ch("}"));
      seen.push(id2);
    }
  }
  out.addShort(0x7d7d7dn, 3);
}
