"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Records } from "../../../../rust/records.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf, int, letters } from "dough";
import { xmlEscapeEntity } from "../../../bun-core/string/immutable/escape-html.ts";
import { mergeSortSliceBy2 } from "../../../collections/index-sort.ts";
import type { Meta } from "./index.ts";
import { Source } from "./info.ts";
import type { FileResult } from "../results.ts";

/** The parts of a problem that get printed. */
class Problem implements Value {
  constructor(
    readonly line: usize,
    readonly column: usize,
    readonly message: Bytes,
    /** `eslint(no-debugger)`, or nothing. */
    readonly code: Pinned<Buf>,
    readonly isError: boolean,
  ) {}
}

/** A file's problems, already printed. */
class File implements Value {
  constructor(
    readonly name: Inline<Pinned<Buf>>,
    readonly problems: Inline<Pinned<Buf>>,
    public all: usize,
    public errors: usize,
  ) {}

  moved(): File {
    return new File(this.name.moved(), this.problems.moved(), this.all, this.errors);
  }

  become(this: Pinned<File>, other: File): void {
    this.name.become(other.name);
    this.problems.become(other.problems);
    this.all = other.all;
    this.errors = other.errors;
  }

  static default(): File {
    "use inline";
    return new File(/* name */ new Buf(), /* problems */ new Buf(), /* all */ 0, /* errors */ 0);
  }
}

/**
 * Returns the files that have problems. `writeProblem` prints one problem.
 *
 * Names, locations and texts come from oxlint's `Info`, so everything without a location ends up in one file without a
 * name. The files are sorted by name, like in oxlint's `junit`.
 */
function group(results: Lasting<FileResult[]>, meta: Pinned<Meta>, writeProblem: (a: Pinned<Buf>, b: Problem) => void): Records<File> {
  const files = pinned(new Records<File>());
  const nameless = pinned(File.default());
  for (const result of results) {
    if (result.messages.length === 0) continue;
    const file = pinned(File.default());
    const source = Source.new(result, meta);
    for (const message of result.messages.all()) {
      const info = pinned(source.info(message));
      const problem: Problem = new Problem(info.start.line, info.start.column, info.message, info.code ?? pinned(new Buf()), info.isError);
      const name = info.filename;
      const to = name.length === 0 ? nameless : file;
      if (to.all === 0) to.name.become(Buf.of(name));
      to.all++;
      to.errors += bitOf(problem.isError);
      writeProblem(to.problems, problem);
    }
    if (file.all > 0) files.push(file);
  }
  if (nameless.all > 0) files.push(nameless);
  mergeSortSliceBy2(files.all(), (a: Pinned<File>, b: Pinned<File>): int => orderOfBytes(a.name.bytes(), b.name.bytes()));
  return files.moved();
}

/**
 * Every value in the document is escaped here. oxlint prints file and rule names unescaped, so a file named
 * `a"><x y=".js` can change the structure of its report.
 */
function writeXmlEscaped(out: Pinned<Buf>, text: Bytes): void {
  for (const byte of text) {
    const entity = xmlEscapeEntity(byte);
    if (entity !== null) out.add(entity);
    else out.push(byte);
  }
}

export function writeCheckstyle(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  const files = pinned(
    group(results, meta, (out: Pinned<Buf>, problem: Problem): void => {
      const severity = problem.isError ? "error" : "warning";
      out.addText('<error line="');
      out.addDigits(problem.line);
      out.addText('" column="');
      out.addDigits(problem.column);
      out.addText('" severity="');
      out.addText(severity);
      out.addText('" message="');
      writeXmlEscaped(out, problem.message);
      out.addText('" source="');
      writeXmlEscaped(out, problem.code.bytes());
      out.addShort(0x3e2f2022n, 4);
    }),
  );
  out.addText('<?xml version="1.0" encoding="utf-8"?><checkstyle version="4.3">');
  const all = files.all();
  for (let i = 0; i < all.length; i++) {
    const file = all[i];
    out.add(i > 0 ? letters(' <file name="') : letters('<file name="'));
    writeXmlEscaped(out, file.name.bytes());
    out.addShort(0x3e22n, 2);
    out.add(file.problems.bytes());
    out.addShort(0x3e656c69662f3cn, 7);
  }
  out.addText("</checkstyle>\n");
}

export function writeJunit(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  const files = pinned(
    group(results, meta, (out: Pinned<Buf>, problem: Problem): void => {
      const tag = problem.isError ? "error" : "failure";
      out.addText('\n        <testcase name="');
      writeXmlEscaped(out, problem.code.bytes());
      out.addText('">\n            <');
      out.addText(tag);
      out.addText(' message="');
      writeXmlEscaped(out, problem.message);
      out.addShort(0x20656e696c3e22n, 7);
      out.addDigits(problem.line);
      out.addText(", column ");
      out.addDigits(problem.column);
      out.addShort(0x202cn, 2);
      writeXmlEscaped(out, problem.message);
      out.addShort(0x2f3cn, 2);
      out.addText(tag);
      out.addText(">\n        </testcase>");
    }),
  );
  const all = files.all();
  let sum: usize = 0;
  for (const item of all) sum += item.all;
  const files2 = files.all();
  let sum2: usize = 0;
  for (const item of files2) sum2 += item.errors;
  const name = meta.isOxlint ? "Oxlint" : "bun lint";
  out.addText('<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="');
  out.addText(name);
  out.addText('" tests="');
  out.addDigits(sum);
  out.addText('" failures="');
  out.addDigits(sum - sum2);
  out.addText('" errors="');
  out.addDigits(sum2);
  out.addShort(0xa3e22n, 3);
  const files3 = files.all();
  for (let i = 0; i < files3.length; i++) {
    const file = files3[i];
    out.add(i > 0 ? letters('\n    <testsuite name="') : letters('    <testsuite name="'));
    writeXmlEscaped(out, file.name.bytes());
    const { all, errors } = file;
    out.addText('" tests="');
    out.addDigits(all);
    out.addText('" disabled="0" errors="');
    out.addDigits(errors);
    out.addText('" failures="');
    out.addDigits(all - errors);
    out.addShort(0x3e22n, 2);
    out.add(file.problems.bytes());
    out.addText("\n    </testsuite>");
  }
  out.addText("\n</testsuites>\n");
}
