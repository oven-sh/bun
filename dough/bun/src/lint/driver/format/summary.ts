"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../../rust/bytes.ts";
import { Formatter } from "../../../../rust/formatting.ts";
import { addAsUtf8 } from "../../../../rust/highway.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { i64, u64 } from "dough";
import { Elapsed } from "../../../bun-core/output.ts";
import { stringDefault } from "../../../common/answers.ts";
import { Severity } from "../../context.ts";
import { writePretty } from "./excerpt.ts";
import { Format, type Meta, formatFormat } from "./index.ts";
import { plural } from "./stylish.ts";
import { Counts, FileResult } from "../results.ts";
import { Details, LintMessage, NotNumbers, type Suggestion, type Suppression } from "../../linter/message.ts";
import { type Cow, CowKind, cowDefault_739 } from "../../../model/alloc/borrow.ts";

const NO_FILES: Bytes = bytesOf("No files found to lint. Please check your paths and ignore patterns.");

export function writeError(out: Pinned<Buf>, colors: boolean, text: Bytes): void {
  let x: true | null;
  if (colors) {
    out.addText("\u001b[31merror\u001b[0m\u001b[2m:\u001b[0m ");
    addAsUtf8(out, text);
    out.push(10);
    x = true;
  } else {
    out.addShort(0x203a726f727265n, 7);
    addAsUtf8(out, text);
    out.push(10);
    x = true;
  }
}

export function tooManyWarnings(most: i64): Buf {
  return Buf.ofText(`Found too many warnings (maximum: ${most}).`);
}

/** Prints `Fixed 2 problems in 1 file`, if `--fix` fixed anything. */
export function writeFixed(out: Pinned<Buf>, colors: boolean, problems: usize, files: usize): void {
  if (problems > 0) {
    let x: true | null;
    if (colors) {
      out.addShort(0x206465786946n, 6);
      out.addDigits(problems);
      out.addShort(0x6d656c626f727020n, 8);
      out.addText(plural(problems));
      out.addShort(0x206e69206d325b1bn, 8);
      out.addDigits(files);
      out.addShort(0x656c696620n, 5);
      out.addText(plural(files));
      out.addShort(0xa6d305b1bn, 5);
      x = true;
    } else {
      out.addShort(0x206465786946n, 6);
      out.addDigits(problems);
      out.addShort(0x6d656c626f727020n, 8);
      out.addText(plural(problems));
      out.addShort(0x206e6920n, 4);
      out.addDigits(files);
      out.addShort(0x656c696620n, 5);
      out.addText(plural(files));
      out.push(10);
      x = true;
    }
  }
}

/** Prints the last line. `fixed` is the number of files written, or 0 if that was already printed. */
export function write(out: Pinned<Buf>, colors: boolean, found: Pinned<Counts>, files: usize, fixed: usize, ms: number): void {
  const took = new Elapsed(colors, ms);
  const noun = files === 1 ? "file" : "files";
  const fixed2 = fixed > 0 ? `, fixed ${fixed}` : "";
  if (found.errors + found.warnings === 0) {
    let x: true | null;
    if (colors) {
      const formatter = new Formatter();
      took.fmt(formatter);
      out.addText("\u001b[32m\xe2\x9c\x93\u001b[0m No problems\u001b[2m in ");
      out.addDigits(files);
      out.push(32);
      out.addText(noun);
      out.addText(fixed2);
      out.push(32);
      out.addText(formatter.text);
      out.addShort(0xa6d305b1bn, 5);
      x = true;
    } else {
      const formatter = new Formatter();
      took.fmt(formatter);
      out.addText("\xe2\x9c\x93 No problems in ");
      out.addDigits(files);
      out.push(32);
      out.addText(noun);
      out.addText(fixed2);
      out.push(32);
      out.addText(formatter.text);
      out.push(10);
      x = true;
    }
    return;
  }
  let x: true | null;
  if (colors) {
    const formatter = new Formatter();
    took.fmt(formatter);
    out.addText("\u001b[2mLinted ");
    out.addDigits(files);
    out.push(32);
    out.addText(noun);
    out.addText(fixed2);
    out.push(32);
    out.addText(formatter.text);
    out.addShort(0xa6d305b1bn, 5);
    x = true;
  } else {
    const formatter = new Formatter();
    took.fmt(formatter);
    out.addShort(0x206465746e694cn, 7);
    out.addDigits(files);
    out.push(32);
    out.addText(noun);
    out.addText(fixed2);
    out.push(32);
    out.addText(formatter.text);
    out.push(10);
    x = true;
  }
}

/**
 * Includes the final newline. The output is never empty, because oxlint prints its last two lines even with no
 * problems or with `--silent`.
 */
export function writeDefault(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  writePretty(out, results, meta);
  if (out.length !== 0) out.push(10);
  const maxWarningsExceeded = meta.maxWarningsExceeded;
  if (maxWarningsExceeded !== null) {
    const most = maxWarningsExceeded[0];
    writeError(out, meta.color, tooManyWarnings(most).bytes());
  }
  const run = meta.run;
  write(out, meta.color, meta.found.copy(), run.files, meta.fixed, run.seconds * 1000);
}

/**
 * Everything oxlint prints when it finds no files to lint. It never asks the format to print problems then, so there's
 * no empty document, only what the format prints at the very end of a run. `isError` is false with
 * `--no-error-on-unmatched-pattern`.
 */
export function withoutFiles(format: Format, meta: Pinned<Meta>, isError: boolean): Buf {
  const out = pinned(new Buf());
  if (isError && format === Format.OxlintDefault) {
    writeError(out, meta.color, NO_FILES);
    return out.moved();
  }
  if (isError) {
    out.add(NO_FILES);
    out.push(10);
  }
  if (format === Format.OxlintDefault || format === Format.OxlintGithub || format === Format.OxlintJson) {
    const room = pinned(formatFormat(format, [], meta));
    out.add(room.bytes());
    room.length = 0;
  }
  return out.moved();
}

/**
 * oxlint's errors about `oxlint-suppressions.json`. They have no rule and no location, and are in a file without a
 * name or text.
 */
export function suppressionErrors(hasUnused: boolean, hasNew: boolean): Pinned<FileResult> | null {
  const unused: Pinned<LintMessage> | null = hasUnused
    ? new LintMessage(
        /* ruleId */ null,
        Severity.Error,
        /* message */ Buf.ofText("There are suppressions that do not occur anymore."),
        /* messageId */ null,
        /* line */ 0,
        /* column */ 0,
        /* end */ null,
        /* isFatal */ false,
        /* claim */ null,
        /* fix */ null,
        /* suggestions */ new Records<Suggestion>(),
        new Vec<Suppression>(),
        /* commentsApplyAt */ null,
        NotNumbers.default(),
        boxed(
          new Details(
            /* firstLabel */ cowDefault_739<string, string>(stringDefault),
            /* labels */ new Vec<[[u32, u32], [u32, u32], Cow<string, string>]>(),
            /* help */ { kind: CowKind.Borrowed, value: "Run `oxlint --prune-suppressions` to remove unused suppressions." },
            /* note */ cowDefault_739<string, string>(stringDefault),
            /* typescriptCode */ 0,
          ),
        ),
        /* constantHelp */ null,
        /* reported */ 0,
      )
    : null;
  const new_: Pinned<LintMessage> | null = hasNew
    ? new LintMessage(
        /* ruleId */ null,
        Severity.Error,
        /* message */ Buf.ofText("There are new violations not covered by the suppressions file."),
        /* messageId */ null,
        /* line */ 0,
        /* column */ 0,
        /* end */ null,
        /* isFatal */ false,
        /* claim */ null,
        /* fix */ null,
        /* suggestions */ new Records<Suggestion>(),
        new Vec<Suppression>(),
        /* commentsApplyAt */ null,
        NotNumbers.default(),
        boxed(
          new Details(
            /* firstLabel */ cowDefault_739<string, string>(stringDefault),
            /* labels */ new Vec<[[u32, u32], [u32, u32], Cow<string, string>]>(),
            /* help */ { kind: CowKind.Borrowed, value: "Run `oxlint --suppress-all` to update the suppressions file." },
            /* note */ cowDefault_739<string, string>(stringDefault),
            /* typescriptCode */ 0,
          ),
        ),
        /* constantHelp */ null,
        /* reported */ 0,
      )
    : null;
  const all: Lasting<Pinned<LintMessage>[]> = unused !== null ? [unused] : [];
  const lintMessages: Lasting<Pinned<LintMessage>[]> = new_ !== null ? [new_] : [];
  const messages = pinned(new Vec<Pinned<LintMessage>>());
  messages.add(all);
  messages.add(lintMessages);
  if (messages.length !== 0) {
    const counts = pinned(Counts.of(messages.all()));
    const text = pinned(new Buf());
    return new FileResult(
      /* path */ new Buf(),
      messages.moved(),
      /* suppressed */ new Vec<Pinned<LintMessage>>(),
      /* thrown */ null,
      /* hadTypes */ false,
      counts.moved(),
      text,
      /* lineStarts */ null,
      /* runKeys */ new Vec<[u64, Wide]>(),
      /* isFixed */ false,
      /* fixes */ 0,
      /* fixedText */ null,
      /* linted */ null,
      /* deprecated */ null,
    );
  }
  return null;
}
