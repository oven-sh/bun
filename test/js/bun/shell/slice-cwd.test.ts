import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

// With the variable, `cat` is the one that is built in, as it always is on Windows.
test.concurrent.each([
  ["a program", undefined],
  ["a built-in command", "1"],
])("which file a slice of a relative path after < is of, with .cwd() (%s)", async (_, builtins) => {
  const script = `
    const sized = name => {
      const file = Bun.file(name);
      file.size;
      return file;
    };
    const slices = {
      "(2, 5)": name => Bun.file(name).slice(2, 5),
      "(2)": name => Bun.file(name).slice(2),
      "(1).slice(1, 4)": name => Bun.file(name).slice(1).slice(1, 4),
      "(2, 5) after size": name => sized(name).slice(2, 5),
      "(-3)": name => Bun.file(name).slice(-3),
      "(-99)": name => Bun.file(name).slice(-99),
      "(1, -1)": name => Bun.file(name).slice(1, -1),
      "(-4).slice(1)": name => Bun.file(name).slice(-4).slice(1),
      "(-4, -8).slice(1)": name => Bun.file(name).slice(-4, -8).slice(1),
      "(2) after size": name => sized(name).slice(2),
      "(2, 5) cloned": name => structuredClone(Bun.file(name).slice(2, 5)),
      "(2, 5) of a Response": name => new Response(Bun.file(name).slice(2, 5)),
      "(-99) of a Response": name => new Response(Bun.file(name).slice(-99)),
      "(-3) in the same folder": name => Bun.file(name).slice(-3),
    };
    const result = {};
    for (const form in slices) {
      result[form] = [];
      for (const name of ["both", "child", "parent", process.env.PARENT_FILE]) {
        const { stdout, stderr, exitCode } = await Bun.$\`cat < \${slices[form](name)}\`
          .cwd(form.endsWith("folder") ? "." : "sub")
          .nothrow()
          .quiet()
          .catch(({ code }) => ({ stdout: code }));
        result[form].push(exitCode ? String(stderr).trim() : String(stdout));
      }
    }
    console.log(JSON.stringify(result));
  `;
  using dir = tempDir("shell-slice-cwd", {
    both: "0123456789",
    parent: "0123456789",
    sub: { both: "abcdefghijklmnop", child: "abcdefghijklmnop" },
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    cwd: String(dir),
    env: {
      ...bunEnv,
      BUN_ENABLE_EXPERIMENTAL_SHELL_BUILTINS: builtins,
      PARENT_FILE: join(String(dir), "parent"),
    },
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

  const missing = (name: string) => `bun: No such file or directory: ${name}`;
  const another = (name: string) =>
    `bun: ${name}: this slice is of the file in the program's working directory, which is not the shell's. Use an absolute path`;
  // These start and end where they do in any file.
  const inCwd = (child: string, parent: string) => [child, child, missing("parent"), parent];
  // The end of the file that this process found is in these.
  const measured = (parent: string) => [another("both"), another("child"), missing("parent"), parent];
  expect(JSON.parse(stdout)).toEqual({
    "(2, 5)": inCwd("cde", "234"),
    "(2)": inCwd("cdefghijklmnop", "23456789"),
    "(1).slice(1, 4)": inCwd("cde", "234"),
    "(2, 5) after size": inCwd("cde", "234"),
    "(-3)": measured("789"),
    "(-99)": measured("0123456789"),
    "(1, -1)": measured("12345678"),
    "(-4).slice(1)": measured("789"),
    "(-4, -8).slice(1)": measured(""),
    "(2) after size": [another("both"), "cdefghijklmnop", missing("parent"), "23456789"],
    "(2, 5) cloned": measured("234"),
    "(2, 5) of a Response": ["234", missing("child"), "234", "234"],
    "(-99) of a Response": ["0123456789", missing("child"), "0123456789", "0123456789"],
    "(-3) in the same folder": ["789", missing("child"), "789", "789"],
  });
  expect(exitCode).toBe(0);
});
