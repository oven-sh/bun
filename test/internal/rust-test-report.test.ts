/**
 * scripts/rust-test.ts is the cargo-test step of CI. scripts/rust-test-report.ts reads what cargo prints for it, and
 * says a failure in an annotation of the Buildkite build.
 *
 * The files of rust-test-records/ hold lines that cargo 1.102.0-nightly (nightly-2026-11-14) printed for
 * `cargo test --no-run --no-fail-fast --message-format=json-diagnostic-rendered-ansi -p sample` in a workspace whose
 * package is at src/sample: the lines of rustc's messages alone, with `$REPO` for the folder of the workspace.
 *   lib-error            an error in the code of the library, which the library and its tests both say
 *   passes-with-records  a macro that prints a line of JSON while it is expanded, and a warning
 *   test-errors          three test targets: a message of two lines, two errors in `assert_eq!`, and one of the linker
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { formatAnnotationToHtml } from "../../scripts/build/annotations.ts";
import { stripAnsi } from "../../scripts/buildkite.ts";
import { buildErrors, failedProgram, programName, readerOfCargoMessages } from "../../scripts/rust-test-report.ts";

const text = (...lines: string[]) => lines.join("\n");
const records = (name: string) =>
  readFileSync(path.join(import.meta.dir, "rust-test-records", `${name}.jsonl`), "utf8")
    .replaceAll("$REPO", "/repo")
    .split(/\r?\n/)
    .filter(Boolean);
/** What a build prints and keeps of the lines of a file. */
function read(name: string) {
  const messages = readerOfCargoMessages("/repo", path.posix);
  const printed = records(name).map(line => stripAnsi(messages.read(line).text ?? "(nothing)").split("\n")[0]);
  return { printed, errors: messages.errors };
}

describe("programName", () => {
  test("is the folder of the package and the target, with the same separators on Windows", () => {
    expect(programName("/build", "/build/src/aot/Cargo.toml", "ir_tests", path.posix)).toBe("src/aot ir_tests");
    const build = "C:\\buildkite-agent\\build";
    expect(programName(build, `${build}\\src\\iocp\\Cargo.toml`, "bun_iocp", path.win32)).toBe("src/iocp bun_iocp");
  });
});

describe("readerOfCargoMessages", () => {
  // The fields that cargo gives a `compiler-artifact`.
  const artifact = (test: boolean, executable: string | null) =>
    JSON.stringify({
      reason: "compiler-artifact",
      package_id: "path+file:///repo/src/malloc#bun_malloc@0.0.0",
      manifest_path: "/repo/src/malloc/Cargo.toml",
      target: {
        kind: ["test"],
        crate_types: ["bin"],
        name: "allocator",
        src_path: "/repo/src/malloc/tests/allocator.rs",
      },
      profile: { opt_level: "1", debuginfo: 0, debug_assertions: true, overflow_checks: true, test },
      features: [],
      filenames: ["/repo/target/debug/deps/allocator-0123456789abcdef"],
      executable,
      fresh: false,
    });

  test("a line names a test program to start, and no other line of the build does", () => {
    const messages = readerOfCargoMessages("/repo", path.posix);
    expect(messages.read(artifact(true, "/repo/target/debug/deps/allocator-0123456789abcdef"))).toEqual({
      program: {
        name: "src/malloc allocator",
        executable: "/repo/target/debug/deps/allocator-0123456789abcdef",
        manifestPath: "/repo/src/malloc/Cargo.toml",
      },
    });
    // What is no test, what is no executable, the end of the build, and a line that a cargo that was ended cut short.
    expect(messages.read(artifact(false, "/repo/target/debug/bun_malloc"))).toEqual({});
    expect(messages.read(artifact(true, null))).toEqual({});
    expect(messages.read('{"reason":"build-finished","success":true}')).toEqual({});
    expect(messages.read(artifact(true, "/repo/target/debug/deps/allocator").slice(0, 200))).toEqual({});
    expect(messages.read("")).toEqual({});
    // A message that a macro printed, with fields of a diagnostic that are none.
    const macro = {
      ...JSON.parse(artifact(false, null)),
      reason: "compiler-message",
      message: { rendered: 1, level: 2 },
    };
    expect(messages.read(JSON.stringify(macro))).toEqual({});
    expect(messages.errors).toEqual([]);
  });

  test("an error that the library and its tests both say is printed and kept once", () => {
    const { printed, errors } = read("lib-error");
    expect(printed).toEqual([
      "error[E0308]: mismatched types",
      "(nothing)",
      "For more information about this error, try `rustc --explain E0308`.",
      "(nothing)",
    ]);
    expect(errors.map(error => ({ ...error, rendered: stripAnsi(error.rendered).split("\n")[0] }))).toEqual([
      { program: "src/sample sample", rendered: "error[E0308]: mismatched types" },
    ]);
    // The colours are rustc's: the annotation shows them.
    expect(errors[0]!.rendered).toStartWith("\x1b[1m\x1b[91merror[E0308]\x1b[0m\x1b[1m: mismatched types\x1b[0m\n");
  });

  test("what a macro printed in the shape of a message is no diagnostic, and a warning is printed and not kept", () => {
    expect(read("passes-with-records")).toEqual({
      printed: ["(nothing)", "(nothing)", "warning: unused variable: `unused`"],
      errors: [],
    });
  });

  test("each error is kept with the program whose build said it", () => {
    const { printed, errors } = read("test-errors");
    expect(printed).toEqual([
      "error: this target needs the iocp feature",
      "error[E0369]: binary operation `==` cannot be applied to type `Answer`",
      "error[E0277]: `Answer` doesn't implement `Debug`",
      // The same text for the other side of the `assert_eq!`.
      "(nothing)",
      "Some errors have detailed explanations: E0277, E0369.",
      "For more information about an error, try `rustc --explain E0277`.",
      "error: linking with `cc` failed: exit status: 1",
    ]);
    expect(errors.map(error => error.program)).toEqual([
      "src/sample multiline",
      "src/sample assert_eq",
      "src/sample assert_eq",
      "src/sample link",
    ]);
  });
});

describe("failedProgram", () => {
  // Of build 148551, without most of its 3625 lines `test .. ok`.
  const report = [
    "test compile::tests::every_module_of_bun_keeps_its_types ... FAILED",
    "",
    "failures:",
    "",
    "---- compile::tests::every_module_of_bun_keeps_its_types stdout ----",
    "",
    "thread 'compile::tests::every_module_of_bun_keeps_its_types' (117809) panicked at src/aot/compile/tests.rs:1326:13:",
    "1 of 344 modules of Bun have a type error. The first error of each:",
    "/$bun/js/internal/net/accepted_transport.ts:79:47 TS2345: Argument of type 'number | undefined' is not assignable to parameter of type 'number'.",
    "  Type 'undefined' is not assignable to type 'number'.",
    "",
    "",
    "failures:",
    "    compile::tests::every_module_of_bun_keeps_its_types",
    "",
    "test result: FAILED. 3625 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 82.74s",
  ];
  const bunAot = text(
    "",
    "running 3626 tests",
    "test borrow::tests::a_copy_is_no_borrow ... ok",
    report[0]!,
    "test modules::wrapped::tests::keeps_bodies_reachable_elsewhere ... ok",
    ...report.slice(1),
    "",
    "",
  );

  test("a program of libtest says how many tests failed, and shows its report without the tests that passed", () => {
    expect(failedProgram({ name: "src/aot bun_aot", status: 101, output: bunAot })).toEqual({
      context: "src/aot bun_aot",
      annotation: { title: "src/aot bun_aot - 1 test failed", content: text("running 3626 tests", ...report) },
      priority: 3,
    });
  });

  test("what a test printed past libtest is shown in front of the report", () => {
    // Of build 146989: `alone()` of src/malloc/tests/domains.rs runs the test in a process of its own, which prints its
    // panic and its own report. The report of the program has only the assertion on how that process ended.
    const name = "holes_do_not_use_up_the_mappings_that_the_system_allows";
    const output = text(
      "     Running tests/domains.rs (target/domains/debug/build/bun_malloc/602c0d1f552fca51/out/domains-602c0d1f552fca51)",
      "",
      "running 20 tests",
      "test a_forked_child_can_use_all_heaps ... ok",
      "",
      `thread '${name}' (11313) panicked at src/malloc/tests/domains.rs:699:13:`,
      "50000 mappings",
      `test ${name} ... FAILED`,
      "",
      "failures:",
      "",
      "failures:",
      `    ${name}`,
      "",
      "test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 19 filtered out; finished in 1.27s",
      "",
      `test ${name} ... FAILED`,
      "test many_sizes_in_turn_need_no_more_than_one ... ok",
      "",
      "failures:",
      "",
      `---- ${name} stdout ----`,
      "",
      `thread '${name}' (11292) panicked at src/malloc/tests/domains.rs:100:5:`,
      "assertion failed: status.unwrap().success()",
      "",
      "",
      "failures:",
      `    ${name}`,
      "",
      "test result: FAILED. 19 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 3.79s",
      "",
      "error: test failed, to rerun pass `-p bun_malloc --test domains`",
      "",
    );
    const { annotation } = failedProgram({ name: "bun_malloc with domains", status: 101, output });
    // The count is of the last report, which is the program's.
    expect(annotation.title).toBe("bun_malloc with domains - 1 test failed");
    expect(annotation.content.split("\n")).toEqual(
      output
        .split("\n")
        .filter(line => !line.endsWith(" ... ok"))
        .slice(0, -1),
    );
    expect(annotation.content).toContain("panicked at src/malloc/tests/domains.rs:699:13:\n50000 mappings\n");
  });

  test("a program that a signal ended, or that printed no report, says how it ended", () => {
    // `std::process::abort()` in a test: libtest writes no report. The report of a program that a test ran is not it.
    const output = text(
      "running 2 tests",
      "test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 1 filtered out; finished in 0.00s",
      "test fine ... ",
    );
    expect(failedProgram({ name: "src/sys bun_sys", status: "SIGABRT", output }).annotation.title).toBe(
      "src/sys bun_sys - ended with SIGABRT",
    );
    // A program that did not start has the reason for what it printed.
    expect(failedProgram({ name: "src/sys bun_sys", status: 1, output: "spawn ENOENT" })).toEqual({
      context: "src/sys bun_sys",
      annotation: { title: "src/sys bun_sys - ended with 1", content: "spawn ENOENT" },
      priority: 3,
    });
  });

  test("shows the last 100 lines, and at most 16 KiB of them", () => {
    const lines = Array.from({ length: 250 }, (_, index) => `line ${index} of what a test printed past libtest`);
    const shown = (output: string) => failedProgram({ name: "src/sys bun_sys", status: 1, output }).annotation.content;
    expect(shown(text(...lines, "")).split("\n")).toEqual([
      "... 150 lines before this: see the log of the job",
      ...lines.slice(-100),
    ]);

    const long = lines.map(line => line + Buffer.alloc(500, " x").toString());
    const kept = shown(text(...long)).split("\n");
    expect(kept.length).toBeWithin(25, 40);
    expect(Buffer.byteLength(kept.slice(1).join("\n"))).toBeWithin(16 * 1024 - 600, 16 * 1024 + 1);
    expect(kept).toEqual([
      `... ${250 - (kept.length - 1)} lines before this: see the log of the job`,
      ...long.slice(1 - kept.length),
    ]);
  });

  test("a line of any length does not hide the lines in front of it", () => {
    const cut = (line: string) =>
      line.length > 1024 ? `${line.slice(0, 1024)} ... (${line.length - 1024} more characters)` : line;
    // `assert_eq!` prints each value in one line.
    const value = `[${Buffer.alloc(40_000, "1, ").toString()}]`;
    const output = text(
      "running 1 test",
      "test tests::compares ... FAILED",
      "",
      "failures:",
      "",
      "---- tests::compares stdout ----",
      "",
      "thread 'tests::compares' (7) panicked at src/zstd/encoder/post_split.rs:237:9:",
      "assertion `left == right` failed",
      `  left: ${value}`,
      ` right: ${value}`,
      "",
      "",
      "failures:",
      "    tests::compares",
      "",
      "test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s",
    );
    const program = failedProgram({ name: "src/zstd/encoder bun_zstd_encoder", status: 101, output });
    expect(program.annotation.content.split("\n")).toEqual(output.split("\n").map(cut));

    // The driver of test/aot/library-sweeps says a program that failed in one line, with what it printed.
    const file = "test/aot/library-sweeps/default-export-namespace-every-module.js";
    const record = `{"file":"${file}","state":"fail","stage":"run","actual":"${Buffer.alloc(30_000, "x").toString()}"}`;
    const sweeps = failedProgram({
      name: "test/aot/library-sweeps",
      status: 1,
      output: text(record, "7 programs: 12 s"),
    });
    expect(sweeps.annotation).toEqual({
      title: "test/aot/library-sweeps - ended with 1",
      content: text(cut(record), "7 programs: 12 s"),
    });
  });

  test("a line is not cut in a colour, and its colour does not go on behind it", () => {
    const shown = (output: string) => failedProgram({ name: "src/sys bun_sys", status: 1, output }).annotation.content;
    const plain = Buffer.alloc(1020, "x").toString();
    expect(shown(`${plain}\x1b[31mred and more`)).toBe(`${plain} ... (17 more characters)`);
    const coloured = `\x1b[31m${Buffer.alloc(2000, "x").toString()}`;
    expect(shown(coloured)).toBe(`${coloured.slice(0, 1024)}\x1b[0m ... (${coloured.length - 1024} more characters)`);
  });

  test("the name of a program is text, and is not taken for a failed test file", () => {
    // scripts/update-parallel-allowlist.mjs reads the failed test files out of the annotations of a build.
    const sweeps = failedProgram({ name: "test/aot/library-sweeps", status: 1, output: "" }).annotation;
    const block = formatAnnotationToHtml(sweeps);
    expect(block).toStartWith("<details><summary>test/aot/library-sweeps - ended with 1</summary>");
    expect(block).not.toMatch(/<code>test\/([^<]+)<\/code><\/a> - /);
    const examples = failedProgram({ name: "cargo test --doc -p <a&b>", status: 101, output: "" }).annotation;
    expect(formatAnnotationToHtml(examples)).toStartWith(
      "<details><summary>cargo test --doc -p &lt;a&amp;b&gt; - ended with 101</summary>",
    );
  });
});

describe("buildErrors", () => {
  const place = ({ annotation: { filename, line, column } }: ReturnType<typeof buildErrors>[number]) =>
    filename && `${filename}:${line}:${column}`;

  test("an error has the title and the place that rustc prints, as an error of a build of Bun has", () => {
    const reports = buildErrors(read("test-errors").errors);
    expect(
      reports.map(report => ({ context: report.context, title: report.annotation.title, place: place(report) })),
    ).toEqual([
      // Of two lines: the title is the first, and the place follows the second.
      {
        context: "this target needs the iocp feature",
        title: "this target needs the iocp feature",
        place: "src/sample/tests/multiline.rs:1:1",
      },
      // rustc's record has the place of `assert_eq!` in the toolchain. Its text has the place of the test.
      {
        context: "[E0369] binary operation `==` cannot be applied to type `Answer`",
        title: "[E0369] binary operation `==` cannot be applied to type `Answer`",
        place: "src/sample/tests/assert_eq.rs:5:5",
      },
      {
        context: "[E0277] `Answer` doesn't implement `Debug`",
        title: "[E0277] `Answer` doesn't implement `Debug`",
        place: "src/sample/tests/assert_eq.rs:5:5",
      },
      // An error of the linker has no place: it is of its program.
      {
        context: "src/sample link",
        title: "src/sample link - linking with `cc` failed: exit status: 1",
        place: undefined,
      },
    ]);
    expect(reports.map(report => report.priority)).toEqual([10, 10, 10, 10]);
    expect(records("test-errors").join("\n")).toContain("/lib/rustlib/src/rust/library/core/src/macros/mod.rs");
  });

  test("the block is rustc's text from its start, with the command of a linker cut short", () => {
    const [multiline, , , link] = read("test-errors").errors;
    expect(stripAnsi(buildErrors([multiline!])[0]!.annotation.content).split("\n")).toEqual([
      "error: this target needs the iocp feature",
      "       enable it with --features iocp",
      " --> src/sample/tests/multiline.rs:1:1",
      "  |",
      '1 | compile_error!("this target needs the iocp feature\\nenable it with --features iocp");',
      "  | ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^",
    ]);
    const rendered = link!.rendered.trimEnd().split("\n");
    const shown = buildErrors([link!])[0]!.annotation.content.split("\n");
    expect(rendered[2]!.length).toBeGreaterThan(1024);
    expect(shown[2]).toBe(`${rendered[2]!.slice(0, 1024)}\x1b[0m ... (${rendered[2]!.length - 1024} more characters)`);
    expect([...shown.slice(0, 2), ...shown.slice(3)]).toEqual([...rendered.slice(0, 2), ...rendered.slice(3)]);
    expect(stripAnsi(shown.join("\n"))).toContain("rust-lld: error: undefined symbol: highway_index_of_char");
  });

  test("a build has at most 20 blocks of errors, and one more that lists the others", () => {
    const [error] = read("lib-error").errors;
    const many = Array.from({ length: 23 }, (_, index) => ({
      ...error!,
      rendered: error!.rendered.replace("E0308", `E03${index + 10}`),
    }));
    const reports = buildErrors(many);
    expect(reports.slice(0, 20).map(report => report.context)).toEqual(
      many.slice(0, 20).map((_, index) => `[E03${index + 10}] mismatched types`),
    );
    expect(reports.slice(20)).toEqual([
      {
        context: "more errors of the test build",
        annotation: {
          title: "3 more errors of the test build",
          content: text(
            "error[E0330]: mismatched types",
            "error[E0331]: mismatched types",
            "error[E0332]: mismatched types",
          ),
        },
        priority: 10,
      },
    ]);
    expect(buildErrors(many.slice(0, 20))).toHaveLength(20);
    expect(buildErrors([])).toEqual([]);
  });
});
