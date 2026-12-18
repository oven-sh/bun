import { $ } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("$ with Bun.file prints the path", async () => {
  expect(await $`echo ${Bun.file(import.meta.path)}`.text()).toBe(`${import.meta.path}\n`);
  expect(await $`echo ${import.meta.path}`.text()).toBe(`${import.meta.path}\n`);
});

// The path with a space has to be quoted, the one in a string only written as it is.
describe.each(["source.txt", "a source.txt"])("$ with a slice of Bun.file: %s", name => {
  const env = bunEnv as Record<string, string>;
  const program = [bunExe(), "-e", "process.stdin.pipe(process.stdout)"];
  const source = () => {
    const dir = tempDir("shell-file-slice", { [name]: "0123456789" });
    const path = join(String(dir), name);
    return { dir, path, slice: Bun.file(path).slice(2, 5), [Symbol.dispose]: () => dir[Symbol.dispose]() };
  };

  // `cat` is a builtin on Windows only.
  test.each([
    ["cat", (slice: Blob) => $`cat < ${slice}`, "234"],
    ["cat, without a blank", (slice: Blob) => $`cat <${slice}`, "234"],
    ["a program", (slice: Blob) => $`${program} < ${slice}`.env(env), "234"],
    ["a pipeline", (slice: Blob) => $`echo ${"é"} && cat < ${slice} | cat`, "é\n234"],
    ["$(...)", (slice: Blob) => $`echo $(cat < ${slice})`, "234\n"],
    ["(...) and with operators close by", (slice: Blob) => $`(cat<${slice});cat<${slice}&&echo`, "234234\n"],
  ])("behind `<` of %s it is the slice", async (_, command, expected) => {
    using file = source();
    expect(await command(file.slice).text()).toBe(expected);
  });

  test("everywhere else it is the path, as for a whole file", async () => {
    using file = source();
    const { path, slice } = file;
    expect(await $`cat ${slice}`.text()).toBe("0123456789");
    expect(await $`cat < ${Bun.file(path.slice(0, -4)).slice(1)}.txt`.text()).toBe("0123456789");
    expect(await $`echo ${slice} "<${slice}" '<'${slice}`.text()).toBe(`${path} <${path} <${path}\n`);
    await $`echo written > ${slice}`;
    expect(readFileSync(path, "utf8")).toBe("written\n");
  });
});

test("$ with a slice of Bun.file behind `<` of the builtin cat", async () => {
  using dir = tempDir("shell-file-slice-builtin", {
    "source.txt": "0123456789",
    "large.txt": Buffer.alloc(1024 * 1024, "0123456789abcdef").toString(),
    "run.js": `
      import { $ } from "bun";
      const file = Bun.file("source.txt");
      const results = [
        await $\`cat < \${file.slice(2, 5)}\`.text(),
        await $\`cat < \${file.slice(2, 8).slice(1)}\`.text(),
        await $\`cat < \${file.slice(8, 50)}\`.text(),
        await $\`cat < \${file.slice(3, 3)}\`.text(),
        await $\`cat < \${file.slice(0, 2)} && cat < \${file.slice(2, 4)}\`.text(),
        await $\`cat < \${file.slice(2, 5)} | cat\`.text(),
        await $\`echo $(cat < \${file.slice(2, 5)}) $(cat < \${new Response("567")})\`.text(),
        (await $\`cat < \${Bun.file("large.txt").slice(5, -5)}\`.text()).length,
      ];
      console.log(JSON.stringify(results));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "run.js"],
    env: { ...bunEnv, BUN_ENABLE_EXPERIMENTAL_SHELL_BUILTINS: "1" },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: JSON.stringify(["234", "34567", "89", "", "0123", "234", "234 567\n", 1024 * 1024 - 10]) + "\n",
    stderr: "",
    exitCode: 0,
  });
});

test.each([
  ["cat", "cat"],
  ["a program", [bunExe(), "-e", "process.stdin.pipe(process.stdout)"]],
])("$ with a slice of a missing file behind `<` of %s fails like the path", async (_, command) => {
  using dir = tempDir("shell-file-slice-missing", {});
  const path = join(String(dir), "missing.txt");
  const run = async (input: Blob | string) => {
    const { stdout, stderr, exitCode } = await $`${command} < ${input}`
      .env(bunEnv as Record<string, string>)
      .nothrow()
      .quiet();
    return { stdout: stdout.toString(), stderr: stderr.toString().trim(), exitCode };
  };
  const ofPath = await run(path);
  expect(ofPath).toMatchObject({ stdout: "", stderr: expect.stringContaining(path), exitCode: 1 });
  expect(await run(Bun.file(path).slice(1))).toEqual(ofPath);
});

test("$ with a Response behind `<` at the end of $(...)", async () => {
  expect(await $`echo $(cat < ${new Response("567")})`.text()).toBe("567\n");
});
