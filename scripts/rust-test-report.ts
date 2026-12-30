/**
 * What scripts/rust-test.ts reads of cargo's messages, and what it says about a failure in an annotation of the
 * Buildkite build. Loading this file runs nothing, so a test can.
 */

import nodePath from "node:path";
import { parseAnnotations, type Annotation } from "./build/annotations.ts";
import { stripAnsi } from "./buildkite.ts";

/** Of the text of one block. Buildkite takes 1 MiB for a context, and every lane adds a block to it. */
const textLimit = 16 * 1024;
/** What scripts/runner.node.ts shows of a test file. */
const tailLines = 100;
/** A linker's command is one line of any length, and so is a value that a test prints. */
const lineLimit = 1024;
/** Of one test build. One more block lists the others. */
const buildErrorLimit = 20;

/** What reportAnnotationToBuildkite() of scripts/buildkite.ts takes, once formatAnnotationToHtml() has the block. */
export interface Report {
  context: string;
  annotation: Annotation;
  priority: number;
}

/**
 * The name of a test program: the folder of its package and its target. It is the context of its annotation, so it is
 * the same on every platform.
 */
export function programName(repo: string, manifestPath: string, target: string, path = nodePath): string {
  return `${path.relative(repo, path.dirname(manifestPath)).replaceAll("\\", "/")} ${target}`;
}

export interface TestExecutable {
  name: string;
  executable: string;
  manifestPath: string;
}

/** An error of rustc in the test build. */
export interface BuildError {
  /** As rustc prints it. */
  rendered: string;
  /** The program whose build said it. */
  program: string;
}

/**
 * Reads the lines that one `cargo test --no-run --message-format=json..` prints. A line names a test program to start,
 * or holds a diagnostic of rustc: text for stderr, and an error to keep.
 *
 * A diagnostic that several units say is read once, as cargo itself prints it once: a crate's library and its tests are
 * compiled from the same files. What a macro printed in the shape of a message is no diagnostic and goes nowhere, as
 * where cargo prints the diagnostics. `renderRustcMessage` of scripts/build/rust/run.ts reads the same records.
 */
export function readerOfCargoMessages(repo: string, path = nodePath) {
  const errors: BuildError[] = [];
  const said = new Set<string>();
  return {
    errors,
    read(line: string): { program?: TestExecutable; text?: string } {
      let record;
      try {
        // The last line of a cargo that was ended can be a part of one.
        record = line.startsWith("{") ? JSON.parse(line) : undefined;
      } catch {}
      const { reason, manifest_path: manifestPath, target, profile, executable, message } = record ?? {};
      if (typeof manifestPath !== "string" || typeof target?.name !== "string") return {};
      const name = programName(repo, manifestPath, target.name, path);
      if (reason === "compiler-artifact") {
        return profile?.test && executable ? { program: { name, executable, manifestPath } } : {};
      }
      const { rendered, level } = (reason === "compiler-message" && message) || {};
      if (typeof rendered !== "string" || said.has(rendered)) return {};
      said.add(rendered);
      if (typeof level === "string" && level.startsWith("error")) errors.push({ rendered, program: name });
      return { text: rendered };
    },
  };
}

/** A line that is longer than `lineLimit` keeps its start. */
function shortened(line: string): string {
  if (line.length <= lineLimit) return line;
  // Not half of a colour or of a character, and no colour that goes on behind the line.
  const start = line.slice(0, lineLimit).replace(/(?:\x1b(?:\[[0-9;]*)?|[\ud800-\udbff])$/, "");
  return `${start}${start.includes("\x1b[") ? "\x1b[0m" : ""} ... (${line.length - start.length} more characters)`;
}

/** The end of `text` in whole lines: at most `maxLines` of them, and `textLimit` bytes. */
function endOf(text: string, maxLines: number): string {
  const lines = text
    .replace(/^\s*\n/, "")
    .trimEnd()
    .split(/\r?\n/)
    .map(shortened);
  let first = lines.length;
  let bytes = 0;
  while (first > 0 && lines.length - first < maxLines) {
    bytes += Buffer.byteLength(lines[first - 1]!) + 1;
    if (bytes > textLimit) break;
    first--;
  }
  if (first === 0) return lines.join("\n");
  const kept = lines.slice(first).join("\n");
  return `... ${first} ${first === 1 ? "line" : "lines"} before this: see the log of the job\n${kept}`;
}

/** The start of `text` in whole lines: a compiler says first what is wrong. */
function startOf(text: string): string {
  const lines = text.trimEnd().split(/\r?\n/).map(shortened);
  let count = 0;
  let bytes = 0;
  for (; count < lines.length; count++) {
    bytes += Buffer.byteLength(lines[count]!) + 1;
    if (bytes > textLimit) break;
  }
  if (count === lines.length) return lines.join("\n");
  const left = lines.length - count;
  const kept = lines.slice(0, count).join("\n");
  return `${kept}\n... ${left} more ${left === 1 ? "line" : "lines"}: see the log of the job`;
}

export interface FailedProgram {
  name: string;
  /** What it exited with, or the signal that ended it. */
  status: number | string | null;
  /** What it printed: both streams, as they came. */
  output: string;
}

/**
 * A failed test program: the end of what it printed, as scripts/runner.node.ts shows the end of a test file, without
 * the lines of the tests that passed. That is the report of libtest, and in front of it what was printed past libtest:
 * the panic of a test that ran in a process of its own.
 *
 * The name is no link: scripts/update-parallel-allowlist.mjs takes `<code>test/..</code></a> - ` for a failed test
 * file, and a program can have the name of a folder of the tests.
 */
export function failedProgram({ name, status, output }: FailedProgram): Report {
  // A program of libtest that ended by itself says in its last report how many tests failed.
  const [, count] = [...output.matchAll(/^test result: FAILED\. \d+ passed; (\d+) failed;/gm)].at(-1) ?? [];
  const how =
    count && typeof status === "number"
      ? `${count} ${count === "1" ? "test" : "tests"} failed`
      : `ended with ${status}`;
  const content = endOf(output.replace(/^test .* \.\.\. ok\r?\n/gm, ""), tailLines);
  return { context: name, annotation: { title: `${name} - ${how}`, content }, priority: 3 };
}

/**
 * The errors of a test build. The title and the place of each are read from rustc's text by what reads them for a build
 * of Bun (scripts/build/ci.ts), so an error that both say is one annotation. An error without a place, as of a linker,
 * names the program it is of.
 */
export function buildErrors(errors: BuildError[]): Report[] {
  const firstLine = (rendered: string) => stripAnsi(rendered).split("\n", 1)[0]!;
  const reports = errors.slice(0, buildErrorLimit).map(({ rendered, program }): Report => {
    const [parsed] = parseAnnotations(rendered).annotations;
    const title = parsed?.title ?? firstLine(rendered);
    return {
      context: parsed?.filename ? title : program,
      annotation: { ...parsed, title: parsed?.filename ? title : `${program} - ${title}`, content: startOf(rendered) },
      priority: 10,
    };
  });
  const others = errors.slice(buildErrorLimit).map(({ rendered }) => firstLine(rendered));
  if (others.length) {
    const title = `${others.length} more ${others.length === 1 ? "error" : "errors"} of the test build`;
    const annotation = { title, content: startOf(others.join("\n")) };
    reports.push({ context: "more errors of the test build", annotation, priority: 10 });
  }
  return reports;
}
