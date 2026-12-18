import { $ } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

$.nothrow();

/** Runs the text as the source of a command. */
const run = (source: string) => $(Object.assign([source], { raw: [source] }) as any);

async function output(script: string) {
  const { stdout, stderr, exitCode } = await run(script).quiet();
  return { stdout: stdout.toString(), stderr: stderr.toString(), exitCode };
}

describe.concurrent("a tab separates words", () => {
  test.each([
    ["between words", "echo\ta \t b", "a b\n"],
    ["in front of a command", "\techo a\n\t\techo b", "a\nb\n"],
    ["at the end of a line", "echo a\t\n(echo b)\t\n[[ -n c ]]\t\nif true; then echo d; fi\t\necho e", "a\nb\nd\ne\n"],
    ["next to operators", "echo a\t&&\techo b\t|\tcat;\techo c", "a\nb\nc\n"],
    ["after an assignment", "A=1\techo a\tb", "a b\n"],
    ["in $( )", "echo $(\techo a\t)", "a\n"],
  ])("%s", async (_, script, stdout) => {
    expect(await output(script)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test("but not in quotes, after a backslash or in a value", async () => {
    expect(await output("echo 'a\tb' \"c\td\" e\\\tf")).toEqual({
      stdout: "a\tb c\td e\tf\n",
      stderr: "",
      exitCode: 0,
    });
    expect((await $`echo ${"a\tb\r\n"}${"c\r"}`.quiet()).stdout.toString()).toBe("a\tb\r\nc\r\n");
  });
});

describe.concurrent("lines that end with a carriage return and a newline", () => {
  const script = [
    "# a comment",
    "echo a",
    "",
    "A=1",
    "echo $A 'b' # a comment",
    "(echo c)",
    "[[ -n d ]]",
    "if true; then",
    "  echo d",
    "else",
    "  echo no",
    "fi",
    "echo e &&",
    "  echo f;",
    "echo g \\",
    "  h",
    "echo $(echo i",
    "echo j)",
    "echo k > out.txt",
    "cat out.txt",
    "",
  ].join("\r\n");
  const stdout = "a\n1 b\nc\nd\ne\nf\ng h\ni j\nk\n";

  test("in a file", async () => {
    using dir = tempDir("shell-crlf", { "script.sh": script });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "run", "./script.sh"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: out, stderr, exitCode }).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test("a carriage return elsewhere is text", async () => {
    expect(await output("echo a\rb 'c\r\nd'")).toEqual({ stdout: "a\rb c\r\nd\n", stderr: "", exitCode: 0 });
  });
});
