import { $ } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

$.nothrow();

/** Runs the text as the source of a command. */
const run = (source: string) => $(Object.assign([source], { raw: [source] }) as any);

const cases: [name: string, script: string, stdout: string][] = [
  ["after a word", "echo a # c\necho b", "a\nb\n"],
  ["after a variable", "A=1\necho $A # c\necho b", "1\nb\n"],
  ["after a quote", "echo 'a' # it's c\necho b", "a\nb\n"],
  ["after an assignment", "A=1 # c\necho $A b", "1 b\n"],
  ["after a redirection", "echo a > out.txt # c\ncat out.txt\necho b", "a\nb\n"],
  ["after [[ ]]", "[[ -n a ]] # c\necho b", "b\n"],
  ["after ;", "echo a; # c\necho b", "a\nb\n"],
  ["after &&", "echo a && # c\n# d\n\necho b", "a\nb\n"],
  ["after ||", "echo a || # c\necho b", "a\n"],
  ["after |", "echo a | # c\ncat\necho b", "a\nb\n"],
  ["on a line of its own", "# c\necho a\n  # d\necho b\n# e", "a\nb\n"],
  ["several", "echo a # c\n# d\n\n# e\necho b # f\n", "a\nb\n"],
  ["that ends with a backslash", "echo a # c \\\necho b", "a\nb\n"],
  ["after a line that goes on", "echo a \\\n# c\necho b", "a\nb\n"],
  ["in ( )", "(echo a # c )\necho b # d\n)", "a\nb\n"],
  ["in $( )", "echo $(echo a # c )\necho b # d\n)", "a b\n"],
  ["in if", "if true # c\nthen # d\necho a # e\necho b\nelse # f\necho c\nfi # g\necho d", "a\nb\nd\n"],
  ["# in a word", "echo a#b 'c # d' \\# e\necho b", "a#b c # d # e\nb\n"],
];

describe.concurrent("a shell comment ends with its line", () => {
  test.each(cases)("Bun.$: %s", async (_, script, stdout) => {
    using dir = tempDir("shell-comment", {});
    const result = await run(script).cwd(String(dir)).quiet();
    expect({ stdout: result.stdout.toString(), stderr: result.stderr.toString() }).toEqual({ stdout, stderr: "" });
  });

  test("a script in a file", async () => {
    const script = cases.map(([, script]) => script).join("\n");
    using dir = tempDir("shell-comment-file", { "script.sh": script });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "run", "./script.sh"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: cases.map(([, , stdout]) => stdout).join(""),
      stderr: "",
      exitCode: 0,
    });
  });
});

describe.concurrent("a line goes on after an operator", () => {
  test.each([
    ["&&", "echo a &&\n\necho b", "a\nb\n"],
    ["||", "false ||\necho b", "b\n"],
    ["|", "echo a |\n\ncat |\ncat", "a\n"],
  ])("%s", async (_, script, stdout) => {
    const result = await run(script).quiet();
    expect({ stdout: result.stdout.toString(), stderr: result.stderr.toString() }).toEqual({ stdout, stderr: "" });
  });
});
