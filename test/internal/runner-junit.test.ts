/**
 * scripts/runner.node.ts runs the bucket of parallel-safe test files as a single
 * `bun test --parallel` and reads the junit report it writes to decide which files
 * failed (to re-run them alone), what to print per file and what to put in the flaky
 * annotation. parseJunitFileSuites() in scripts/buildkite.ts is that parsing step.
 */
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import {
  appendCrashes,
  endThatFits,
  maxPreviewBytes,
  parseJunitFileSuites,
  previewOfBunTest,
  previewOfNodeTest,
} from "../../scripts/buildkite.ts";

const parse = (xml: string) => Object.fromEntries(parseJunitFileSuites(xml));

describe("parseJunitFileSuites", () => {
  test("reports each file from its own suite, not from the describe suites nested in it", () => {
    // Shape of bun's reporter: a suite per file, and inside it a suite per describe
    // block, every one of them carrying the file attribute. The file suite's counts
    // include the describe blocks; its time is the file's wall clock, theirs is the
    // sum of their tests.
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="5" assertions="5" failures="2" skipped="0" time="2.5">
  <testsuite name="test/a.test.ts" file="test/a.test.ts" tests="4" assertions="4" failures="2" skipped="0" time="1.5" hostname="ci">
    <testcase name="top level" classname="" time="0.1" file="test/a.test.ts" assertions="1">
      <failure type="AssertionError" message="expect(received).toBe(expected)&#10;&#10;Expected: 2&#10;Received: 1">AssertionError: expect(received).toBe(expected)</failure>
    </testcase>
    <testsuite name="first" file="test/a.test.ts" line="3" tests="1" assertions="1" failures="1" skipped="0" time="0.2" hostname="ci">
      <testcase name="in &quot;first&quot;" classname="first" time="0.2" file="test/a.test.ts" assertions="1">
        <failure type="Error" message="a &lt; b &amp;&amp; c &gt; d" />
      </testcase>
    </testsuite>
    <testsuite name="second" file="test/a.test.ts" line="6" tests="2" assertions="2" failures="0" skipped="0" time="9" hostname="ci">
      <testsuite name="inner" file="test/a.test.ts" line="7" tests="2" assertions="2" failures="0" skipped="0" time="9" hostname="ci">
        <testcase name="fast" classname="second &gt; inner" time="0.3" file="test/a.test.ts" assertions="1" />
        <testcase name="skipped" classname="second &gt; inner" time="0" file="test/a.test.ts" assertions="0">
          <skipped />
        </testcase>
        <testcase name="slow" classname="second &gt; inner" time="8.7" file="test/a.test.ts" assertions="1" />
      </testsuite>
    </testsuite>
  </testsuite>
  <testsuite name="test/b.test.ts" file="test/b.test.ts" tests="1" assertions="1" failures="0" skipped="0" time="0.25" hostname="ci">
    <testcase name="plain" classname="" time="0.01" file="test/b.test.ts" assertions="1" />
  </testsuite>
</testsuites>
`;
    expect(parse(xml)).toEqual({
      "test/a.test.ts": {
        failures: 2,
        seconds: 1.5,
        cases: [
          { name: "top level", message: "expect(received).toBe(expected)\n\nExpected: 2\nReceived: 1" },
          { name: 'in "first"', message: "a < b && c > d" },
        ],
      },
      "test/b.test.ts": { failures: 0, seconds: 0.25, cases: [] },
    });
  });

  test("keys files by their unescaped path with forward slashes", () => {
    // On Windows the reporter writes the path with backslashes; the runner looks files
    // up by their forward-slash path.
    const xml = `<testsuites name="bun test" tests="1" failures="1" time="0.5">
  <testsuite name="test\\js\\a &amp; b.test.ts" file="test\\js\\a &amp; b.test.ts" tests="1" failures="1" time="0.5">
    <testcase name="t" classname="" time="0.1" file="test\\js\\a &amp; b.test.ts" assertions="1">
      <failure type="Error" message="boom" />
    </testcase>
  </testsuite>
</testsuites>
`;
    expect(parse(xml)).toEqual({
      "test/js/a & b.test.ts": { failures: 1, seconds: 0.5, cases: [{ name: "t", message: "boom" }] },
    });
  });

  test("reports the suite bun test --parallel writes for a file whose worker crashed", () => {
    // The coordinator records a synthetic failing case for the file, after any
    // cases the worker reported before it died.
    const xml = `<testsuites name="bun test" tests="1" assertions="0" failures="1" skipped="0" time="0.3">
  <testsuite name="test/crash.test.ts" file="test/crash.test.ts" tests="1" assertions="0" failures="1" skipped="0" time="0.12" hostname="h">
    <testcase name="(worker crashed)" classname="" time="0" file="test/crash.test.ts" assertions="0">
      <failure type="Error" message="worker process crashed before reporting results" />
    </testcase>
  </testsuite>
</testsuites>
`;
    expect(parse(xml)).toEqual({
      "test/crash.test.ts": {
        failures: 1,
        seconds: 0.12,
        cases: [{ name: "(worker crashed)", message: "worker process crashed before reporting results" }],
      },
    });
  });

  test("reports nothing for a report without file suites", () => {
    expect(parse("")).toEqual({});
    expect(parse(`<testsuites name="bun test" tests="0" failures="0" time="0">\n</testsuites>\n`)).toEqual({});
  });
});

test("parseJunitFileSuites reads the report bun test --parallel --reporter=junit writes", async () => {
  using dir = tempDir("runner-junit", {
    "test/describes.test.ts": `
      import { describe, expect, test } from "bun:test";
      test("top level fails", () => expect(1).toBe(2));
      describe("first", () => {
        test('fails in "first"', () => expect("a").toBe("b"));
      });
      describe("second", () => {
        describe("inner", () => {
          test("passes", () => expect(1).toBe(1));
        });
        test("passes too", () => expect(2).toBe(2));
      });
    `,
    "test/plain.test.ts": `
      import { expect, test } from "bun:test";
      test("passes", () => expect(1).toBe(1));
    `,
    "test/crash.test.ts": `
      import { test } from "bun:test";
      test("exits the worker", () => process.exit(7));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--reporter=junit", "--reporter-outfile=report.xml"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("worker crashed");
  const xml = await Bun.file(join(String(dir), "report.xml")).text();

  // The suites describes.test.ts gets: the file's own, "first", "second" and "inner",
  // the last three nested in the first. All of them name the file.
  expect(xml.match(/<testsuite [^>]*\sfile="test[\\/]describes\.test\.ts"/g)).toHaveLength(4);
  const fileSuiteSeconds = Number(/<testsuite name="test[\\/]describes\.test\.ts"[^>]*\stime="([^"]+)"/.exec(xml)![1]);

  expect(parse(xml)).toEqual({
    "test/describes.test.ts": {
      failures: 2,
      seconds: fileSuiteSeconds,
      cases: [
        { name: "top level fails", message: expect.stringContaining("Expected: 2") },
        { name: 'fails in "first"', message: expect.stringContaining('Expected: "b"') },
      ],
    },
    "test/plain.test.ts": { failures: 0, seconds: expect.any(Number), cases: [] },
    "test/crash.test.ts": {
      failures: 1,
      seconds: expect.any(Number),
      cases: [{ name: "(worker crashed)", message: "worker process crashed before reporting results" }],
    },
  });
  expect(exitCode).toBe(1);
});

// What scripts/runner.node.ts shows of the output of a failed test file: in its annotation, in
// the job log and in --results-json. Nothing else in CI has the output of a file that ran
// beside others.
describe("the preview of a test file's output", () => {
  const numbered = (count: number) => Array.from({ length: count }, (_, index) => `line ${index + 1}`);
  const omitted = (count: number) => `\x1b[90m... omitted ${count} lines ...\x1b[0m`;

  test("previewOfNodeTest keeps the first 50 and the last 100 lines of a failed file", () => {
    // The last line is empty: the output ends in a newline.
    const lines = [...numbered(200), "error: the error that ended the file", "      at test.js:3:7", ""];
    expect(previewOfNodeTest(lines.join("\n"), false).split("\n")).toEqual([
      ...lines.slice(0, 50),
      omitted(53),
      ...lines.slice(-100),
    ]);
  });

  test("previewOfNodeTest keeps an output whole until it is more than 10 lines longer than both ends", () => {
    const whole = numbered(159).join("\n") + "\n";
    expect(previewOfNodeTest(whole, false)).toBe(whole);
    const lines = [...numbered(160), ""];
    expect(previewOfNodeTest(lines.join("\n"), false).split("\n")).toEqual([
      ...lines.slice(0, 50),
      omitted(11),
      ...lines.slice(-100),
    ]);
  });

  test("previewOfNodeTest keeps the whole output of a file that passed", () => {
    const stdout = numbered(200).join("\n") + "\n";
    expect(previewOfNodeTest(stdout, true)).toBe(stdout);
  });

  test("previewOfBunTest keeps the last 100 lines, after the marker and a blank line", () => {
    const whole = numbered(110);
    expect(previewOfBunTest(whole)).toBe(whole.join("\n"));
    const lines = numbered(111);
    expect(previewOfBunTest(lines)).toBe(`${omitted(11)}\n\n${lines.slice(-100).join("\n")}`);
  });

  test("appendCrashes puts the crash reports on a line of their own", () => {
    const crashes = "main process killed by SIGABRT but no core file found\n";
    expect({
      afterAFinalNewline: appendCrashes("a\nb\n", crashes),
      // A signal, a sanitizer and the dots of `bun test` end the output in the middle of a line.
      afterALineWithoutEnd: appendCrashes("a\n....", crashes),
      afterNoOutput: appendCrashes("", crashes),
      withoutCrashes: appendCrashes("a\n....", undefined),
    }).toEqual({
      afterAFinalNewline: `a\nb\n${crashes}`,
      afterALineWithoutEnd: `a\n....\n${crashes}`,
      afterNoOutput: crashes,
      withoutCrashes: "a\n....",
    });
  });

  test("endThatFits keeps the end of a preview that is too long for an annotation", () => {
    // Buildkite takes no annotation over 1 MiB: the file would have none, or would leave no room for the next file.
    const omittedBytes = (count: number) => `\x1b[90m... omitted ${count} bytes ...\x1b[0m\n`;
    const text = `the first line\n${Buffer.alloc(200, "x")}\nerror: the last line\n`;
    const longLine = `${Buffer.alloc(2 * 1024 * 1024, "x")}\nerror: the last line\n`;
    const fitted = endThatFits(longLine, maxPreviewBytes);
    expect({
      whatFits: endThatFits(text, 237),
      cut: endThatFits(text, 100),
      // Its first byte would be the second byte of a character.
      cutAtACharacter: endThatFits(Buffer.alloc(200, "é").toString(), 100),
      ofTheRunner: { bytes: Buffer.byteLength(fitted), start: fitted.slice(0, 39), end: fitted.slice(-22) },
    }).toEqual({
      whatFits: text,
      cut: `${omittedBytes(172)}${Buffer.alloc(43, "x")}\nerror: the last line\n`,
      cutAtACharacter: `${omittedBytes(136)}${Buffer.alloc(64, "é")}`,
      ofTheRunner: { bytes: maxPreviewBytes, start: omittedBytes(1310781), end: "\nerror: the last line\n" },
    });
  });
});
