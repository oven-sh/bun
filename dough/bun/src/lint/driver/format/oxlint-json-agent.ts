"use on demand";
"use among threads";
import { Buf, charIn, chars } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, endsWithText, isAsciiGraphic, startsWithText } from "../../../../rust/bytes.ts";
import { shownFloat64 } from "../../../../rust/formatting.ts";
import { lenUtf8Char } from "../../../../rust/rare.ts";
import { isWhitespaceChar } from "../../../../rust/texts.ts";
import { ch, latin1, letters } from "dough";
import { contains, indexOfNeedsEscapeForJavaScriptString } from "../../../bun-core/string/immutable.ts";
import { jsonStringify } from "../../../bun-core/string/index.ts";
import type { Meta } from "./index.ts";
import { Source } from "./info.ts";
import { docsPage, isError, oxlintCode } from "./oxlint.ts";
import type { FileResult } from "../results.ts";
import { type Details, type LintMessage, RuleIdKind } from "../../linter/message.ts";
import { cowDeref2 } from "../../../model/alloc/borrow.ts";
import { splitAtChecked } from "../../../model/core/str.ts";
import { Utf8Chunks } from "../../../model/core/str/lossy.ts";

/** Returns oxlint's docs page for the rule. A JavaScript plugin's rule has none. */
function oxlintJsonAgentUrl(message: Pinned<LintMessage>): Pinned<Buf> | null {
  "use inline";
  const ruleId = message.ruleId;
  if (!(ruleId !== null && ruleId.kind === RuleIdKind.Known)) return null;
  const rule = ruleId.value;
  return docsPage(rule.plugin, bytesNear(rule.name));
}

/**
 * Writes a span that oxlint labels, from byte `start` to byte `end`, with the label's text. There's no end line or end
 * column.
 */
function writeLabel(out: Pinned<Buf>, source: Source, given: [usize, usize], text: string): void {
  const [start, end] = given;
  out.push(ch("{"));
  if (text !== "") {
    out.addText('"label": ');
    jsonStringify(bytesNear(text), out);
    out.push(ch(","));
  }
  const length = Math.max(end - start, 0);
  const position = source.position(start);
  const { line, column } = position;
  out.addText('"span": {"offset": ');
  out.addDigits(start);
  out.addText(',"length": ');
  out.addDigits(length);
  out.addText(',"line": ');
  out.addDigits(line);
  out.addText(',"column": ');
  out.addDigits(column);
  out.addShort(0x7d7dn, 2);
}

/** `JSONReportHandler::render_report` */
function writeDiagnostic(out: Pinned<Buf>, source: Source, message: Pinned<LintMessage>): void {
  out.addText('{"message": ');
  jsonStringify(message.message.bytes(), out);
  const code = oxlintCode(message);
  if (code !== null) {
    out.addText(',"code": ');
    jsonStringify(code.bytes(), out);
  }
  out.add(isError(message) ? letters(',"severity": "error"') : letters(',"severity": "warning"'));
  const url = oxlintJsonAgentUrl(message);
  if (url !== null) {
    out.addShort(0x203a226c7275222cn, 8);
    jsonStringify(url.bytes(), out);
  }
  const messageDetails = message.details;
  const details = messageDetails !== null ? messageDetails.value : null;
  const all: Lasting<[string, string][]> = [
    ["help", message.help()],
    ["note", message.note()],
  ];
  for (const [key, text] of all) {
    if (text !== "") {
      out.addShort(0x222cn, 2);
      out.addText(key);
      out.addShort(0x203a22n, 3);
      jsonStringify(bytesNear(text), out);
    }
  }
  if (source.isAboutAFile) {
    out.addText(',"filename": ');
    jsonStringify(source.name.bytes(), out);
  }
  out.addText(',"labels": [');
  const first = source.span(message);
  if (first !== null) {
    writeLabel(out, source, first, message.firstLabel());
    const detailss: Lasting<Details[]> = details !== null ? [details] : [];
    for (const part of detailss) {
      const cows = part.labels.all();
      for (const [start, end, text] of cows) {
        out.push(ch(","));
        writeLabel(out, source, source.label(start, end), cowDeref2(text));
      }
    }
  }
  out.addShort(0x7d5dn, 2);
}

/** `lint_command_info` of oxlint's `JsonOutputFormatter`. It ends with spaces, not with a newline. */
export function writeJson(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  out.addText('{ "diagnostics": [');
  let isFirst: boolean = true;
  for (const result of results) {
    if (result.messages.length === 0) continue;
    const source = Source.new(result, meta);
    for (const message of result.messages.all()) {
      const old = isFirst;
      isFirst = false;
      if (!old) out.addShort(0xa2cn, 2);
      writeDiagnostic(out, source, message);
    }
  }
  const run = meta.run;
  const runRules = run.rules;
  const rules = runRules !== null ? String(runRules) : "null";
  out.addText('],\n              "number_of_files": ');
  out.addDigits(run.files);
  out.addText(',\n              "number_of_rules": ');
  out.addText(rules);
  out.addText(',\n              "threads_count": ');
  out.addDigits(run.threads);
  out.addText(',\n              "start_time": ');
  out.addText(shownFloat64(run.seconds, null));
  out.addText("\n            }\n            ");
}

/** `compact_message`: the words from `str::split_whitespace`, joined with single spaces. */
function writeCompact(out: Pinned<Buf>, text: Bytes): void {
  // Most texts are already in that form.
  const isPlain2 = indexOfNeedsEscapeForJavaScriptString(text, ch('"')) === null;
  const hasMoreBlanks = contains(text, letters("  ")) || startsWithText(text, " ") || endsWithText(text, " ");
  if (isPlain2 && !hasMoreBlanks) {
    out.add(text);
    return;
  }
  const start = out.length;
  let isAfterBlank: boolean = false;
  const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(text);
  for (let chunk = iterator.next(); chunk !== null; chunk = iterator.next()) {
    let rest = latin1(chunk.valid);
    // Take a run of ASCII word characters in one step, and any other character by itself.
    for (;;) {
      let first: u32 | null = null;
      for (let next: usize = 0; next < rest.length;) {
        const char = charIn(rest, next);
        next = next + char[1];
        first = char[0];
        break;
      }
      if (first === null) break;
      let count = 0;
      for (let i = 0; i < rest.length; i++) {
        if (!isAsciiGraphic(rest.charCodeAt(i))) break;
        count++;
      }
      const parts = splitAtChecked(rest, Math.max(count, lenUtf8Char(first)));
      if (parts === null) break;
      const [part, after] = parts;
      block: {
        if (
          chars(part.slice(0, 4))
            .slice(0, 1)
            .some(a => {
              return isWhitespaceChar(a);
            })
        ) {
          isAfterBlank = true;
          break block;
        }
        const old = isAfterBlank;
        isAfterBlank = false;
        if (old && out.length > start) out.push(ch(" "));
        out.addText(part);
      }
      rest = after;
    }
    if (chunk.invalid.length !== 0) {
      const part = "\xef\xbf\xbd";
      if (
        chars(part.slice(0, 4))
          .slice(0, 1)
          .some(a => {
            return isWhitespaceChar(a);
          })
      ) {
        isAfterBlank = true;
        continue;
      }
      const old = isAfterBlank;
      isAfterBlank = false;
      if (old && out.length > start) out.push(ch(" "));
      out.addText(part);
    }
  }
}

/** Writes one line per problem and nothing else. Here a problem without a location keeps its file name and severity. */
export function writeAgent(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  for (const result of results) {
    if (result.messages.length === 0) continue;
    const source = Source.new(result, meta);
    for (const message of result.messages.all()) {
      out.add(source.name.bytes());
      const span = source.span(message);
      if (span !== null) {
        const start = span[0];
        const position = source.position(start);
        const { line, column } = position;
        out.push(58);
        out.addDigits(line);
        out.push(58);
        out.addDigits(column);
      }
      out.add(isError(message) ? letters(": error") : letters(": warning"));
      const code = oxlintCode(message);
      if (code !== null) {
        out.push(ch(" "));
        out.add(code.bytes());
      }
      out.addShort(0x203an, 2);
      writeCompact(out, message.message.bytes());
      const help = message.help();
      if (help !== "") {
        out.addShort(0x203a706c656820n, 7);
        writeCompact(out, bytesNear(help));
      }
      out.push(10);
    }
  }
}
