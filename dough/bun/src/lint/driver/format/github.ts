"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Formatter, shownFloat64 } from "../../../../rust/formatting.ts";
import { u64OfFloat } from "../../../../rust/integers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import type { Meta } from "./index.ts";
import { Source } from "./info.ts";
import { isError as oxlintIsError } from "./oxlint.ts";
import { plural } from "./stylish.ts";
import type { FileResult } from "../results.ts";

/**
 * `escape_data`, or `escape_property` with `isProperty`. Unlike `github_action`, it doesn't strip
 * terminal escape sequences.
 */
function writeEscaped(out: Pinned<Buf>, text: Bytes, isProperty: boolean): void {
  for (const byte of text) {
    switch (byte) {
      case ch("%"):
        out.addShort(0x353225n, 3);
        continue;
      case 13:
        out.addShort(0x443025n, 3);
        continue;
      case 10:
        out.addShort(0x413025n, 3);
        continue;
      case ch(":"):
        if (isProperty) {
          out.addShort(0x413325n, 3);
          continue;
        }
        break;
      case ch(","):
        if (isProperty) {
          out.addShort(0x433225n, 3);
          continue;
        }
        break;
    }
    out.push(byte);
  }
}

function severity(isError: boolean): Bytes {
  "use inline";
  if (isError) return letters("::error");
  return letters("::warning");
}

/** `get_diagnostic_result_output` */
function writeFound(out: Pinned<Buf>, meta: Pinned<Meta>): void {
  const { warnings, errors } = meta.found;
  if (warnings + errors > 0) out.push(10);
  out.addShort(0x20646e756f46n, 6);
  out.addDigits(warnings);
  out.addShort(0x676e696e72617720n, 8);
  out.addText(plural(warnings));
  out.addShort(0x20646e6120n, 5);
  out.addDigits(errors);
  out.addShort(0x726f72726520n, 6);
  out.addText(plural(errors));
  out.addShort(0xa2en, 2);
  const maxWarningsExceeded = meta.maxWarningsExceeded;
  if (maxWarningsExceeded !== null) {
    const found = maxWarningsExceeded[1];
    out.addText("Exceeded maximum number of warnings. Found ");
    out.addDigits(found);
    out.addShort(0xa2en, 2);
  }
}

/** `LintCommandInfo::format_execution_summary` */
function writeFinished(out: Pinned<Buf>, meta: Pinned<Meta>): void {
  const updatedSuppressions = meta.updatedSuppressions;
  if (updatedSuppressions !== null && !updatedSuppressions) out.addText("Created 'oxlint-suppressions.json' in the root folder.\n");
  else if (updatedSuppressions !== null && updatedSuppressions) out.addText("Updated 'oxlint-suppressions.json'.\n");
  const run = meta.run;
  const milliseconds = u64OfFloat(run.seconds * 1000);
  let x: true | null;
  if (milliseconds < 1000n) {
    out.addText("Finished in ");
    out.addText(String(milliseconds));
    out.addShort(0x736dn, 2);
    x = true;
  } else {
    const how = Formatter.with(1879048224, null, 1);
    out.addText("Finished in ");
    out.addText(how.number(shownFloat64(run.seconds, how.precision)));
    out.push(115);
    x = true;
  }
  out.addShort(0x206e6f20n, 4);
  out.addDigits(run.files);
  out.addShort(0x656c696620n, 5);
  out.addText(plural(run.files));
  const rules = run.rules;
  if (rules !== null) {
    out.addShort(0x206874697720n, 6);
    out.addDigits(rules);
    out.addShort(0x73656c757220n, 6);
  }
  out.addShort(0x20676e69737520n, 7);
  out.addDigits(run.threads);
  out.addText(" threads.\n");
}

/** Includes the final newline. The output is never empty. */
export function write(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  for (const result of results) {
    if (result.messages.length === 0) continue;
    const source = Source.new(result, meta);
    for (const message of result.messages.all()) {
      const info = pinned(source.info(message));
      const code = info.code;
      const title = code !== null ? code.bytes() : letters("oxlint");
      if (info.filename.length === 0) {
        out.add(severity(oxlintIsError(message)));
        out.addShort(0x3d656c74697420n, 7);
        writeEscaped(out, title, true);
        out.addShort(0x3a3an, 2);
        writeEscaped(out, message.message.bytes(), false);
        out.push(10);
        continue;
      }
      const { start, end } = info;
      out.add(severity(info.isError));
      out.addShort(0x3d656c696620n, 6);
      writeEscaped(out, info.filename, true);
      out.addShort(0x3d656e696c2cn, 6);
      out.addDigits(start.line);
      out.addText(",endLine=");
      out.addDigits(end.line);
      out.addShort(0x3d6c6f632cn, 5);
      out.addDigits(start.column);
      out.addText(",endColumn=");
      out.addDigits(end.column);
      out.addShort(0x3d656c7469742cn, 7);
      // oxlint prints a rule's name unescaped, but a plugin's rule name could then end the command early.
      writeEscaped(out, title, true);
      out.addShort(0x3a3an, 2);
      writeEscaped(out, info.filename, false);
      out.push(58);
      out.addDigits(start.line);
      out.push(58);
      out.addDigits(start.column);
      out.addShort(0x203an, 2);
      writeEscaped(out, info.message, false);
      out.push(10);
    }
  }
  // With no files to lint, oxlint doesn't print the counts.
  if (meta.run.files > 0) writeFound(out, meta);
  writeFinished(out, meta);
}
