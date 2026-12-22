import { dlopen, FFIType } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isMusl, isWindows, libcPathForDlopen, tempDir } from "harness";
import { closeSync, openSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";

// On POSIX `cat` is the system binary unless this flag is set. On Windows the builtin is the default.
const builtinEnv = { ...bunEnv, BUN_ENABLE_EXPERIMENTAL_SHELL_BUILTINS: "1" };

// Runs `script` in a child and returns its output, which ends with an `exit=<code>` line unless the child hung or crashed.
async function runScript(script: string, stdin: string | number, quiet: boolean) {
  const run = `Bun.$\`\${{ raw: ${JSON.stringify(script)} }}\`.nothrow()`;
  const trailer = `process.stdout.write("exit=" + r.exitCode + "\\n");`;
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      quiet
        ? `const r = await ${run}.quiet(); process.stdout.write(r.stdout); ${trailer}`
        : `const r = await ${run}; ${trailer}`,
    ],
    env: builtinEnv,
    stdin: typeof stdin === "number" ? stdin : "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  if (typeof stdin === "string") {
    proc.stdin!.write(stdin);
    proc.stdin!.end();
  }
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// Every `cat` reading the same stdin registers with one shared reader.
describe.concurrent("cat (builtin) sharing one stdin reader", () => {
  test.each([
    ["cat; echo ---; cat", "hi\n", true, "hi\n---\n"],
    // With inherited stdout, a command can also finish in a write callback after the EOF callback returned.
    ["cat; echo ---; cat", "hi\n", false, "hi\n---\n"],
    ["cat; cat; cat; cat; cat; cat; echo ---", "hi\n", true, "hi\n---\n"],
    // The subshell reuses the first cat's node id, so a stale listener would call into a node that isn't a cat.
    ["cat; (echo ---; cat)", "hi\n", true, "hi\n---\n"],
    ["echo hi | (cat; echo ---; cat)", "", true, "hi\n---\n"],
  ] as const)("a later cat reads EOF: %s (stdin %j, quiet %p)", async (script, input, quiet, expected) => {
    expect(await runScript(script, input, quiet)).toEqual({ stdout: `${expected}exit=0\n`, stderr: "", exitCode: 0 });
  });

  test.skipIf(isWindows)("cat says that it can't read a directory", async () => {
    const fd = openSync(import.meta.dir, "r");
    try {
      expect(await runScript("cat; cat .; cat < .", fd, false)).toEqual({
        stdout: "exit=1\n",
        stderr: "cat: -: Is a directory\ncat: .: Is a directory\ncat: -: Is a directory\n",
        exitCode: 0,
      });
    } finally {
      closeSync(fd);
    }
  });

  test("a later cat also fails after the first cat failed to read", async () => {
    // read() fails on a directory.
    const fd = openSync(import.meta.dir, "r");
    try {
      const script = "cat || echo first-failed; (echo ---; cat) || echo second-failed";
      expect(await runScript(script, fd, true)).toEqual({
        stdout: "first-failed\n---\nsecond-failed\nexit=0\n",
        stderr: "",
        exitCode: 0,
      });
    } finally {
      closeSync(fd);
    }
  });
});

describe.concurrent("cat (builtin) after a read error", () => {
  // A directory opens but cannot be read. Linux reports that while the read starts.
  test.skipIf(isWindows).each([
    ["cat . || echo failed", false, "failed\n", 1],
    ["true | cat . || echo failed", true, "failed\n", 0],
    ["cat . | cat . || echo failed", false, "failed\n", 2],
    ["cat .; cat .; cat .; cat .; echo after", false, "after\n", 4],
  ] as const)("an operand that cannot be read: %s (quiet %p)", async (script, quiet, expected, messages) => {
    expect(await runScript(script, "", quiet)).toEqual({
      stdout: `${expected}exit=0\n`,
      stderr: Buffer.alloc(23 * messages, "cat: .: Is a directory\n").toString(),
      exitCode: 0,
    });
  });

  test.skipIf(!isLinux)("writes what it read before the error", async () => {
    // glibc before 2.34 has openpty in libutil.
    const { openpty } = dlopen(isMusl ? libcPathForDlopen() : "libutil.so.1", {
      openpty: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    }).symbols;
    const master = new Int32Array(1);
    const slave = new Int32Array(1);
    expect(openpty(master, slave, null, null, null)).toBe(0);
    // After the slave closes, read() on the master returns these bytes and then fails with EIO (5).
    writeSync(slave[0], "read before the error");
    closeSync(slave[0]);
    try {
      expect(await runScript("cat", master[0], false)).toEqual({
        stdout: "read before the errorexit=1\n",
        stderr: "cat: -: Input/output error\n",
        exitCode: 0,
      });
    } finally {
      closeSync(master[0]);
    }
  });
});

test.skipIf(isWindows)("cat (builtin) stops reading while nothing takes its output", async () => {
  using dir = tempDir("shell-cat-backpressure", {});
  const release = join(String(dir), "release");
  expect(await Bun.spawn(["mkfifo", release]).exited).toBe(0);
  // The next stage never reads its stdin. It exits when the test writes to the FIFO.
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", "await Bun.$`cat | sh -c 'read line < release'`.nothrow();"],
    env: builtinEnv,
    cwd: String(dir),
    stdin: "pipe",
    stdout: "inherit",
    stderr: "inherit",
  });
  const chunk = Buffer.alloc(64 * 1024, "a");
  const limit = 16 * 1024 * 1024;
  let taken = 0;
  while (taken < limit) {
    proc.stdin.write(chunk);
    // A flush that stays pending means the pipe is full and cat has stopped.
    const flushed = Promise.resolve(proc.stdin.flush()).then(() => true);
    if (!(await Promise.race([flushed, Bun.sleep(500).then(() => false)]))) break;
    taken += chunk.length;
  }
  writeFileSync(release, "\n");
  expect(taken).toBeLessThan(limit / 4);
  expect(await proc.exited).toBe(0);
});

test("cat (builtin) does not take an empty operand for the working directory", async () => {
  expect(await runScript(`cat "" 2>&1`, "", true)).toEqual({
    stdout: "cat: No such file or directory\nexit=1\n",
    stderr: "",
    exitCode: 0,
  });
});

test.skipIf(!isWindows)("cat (builtin) leaves the rest of stdin to the next command after a write error", async () => {
  using dir = tempDir("shell-cat-write-error", {
    input: Buffer.alloc(1 << 20),
    output: "",
    "count.js": `console.error(require("fs").readFileSync(0).length > 1 << 19);`,
  });
  const readOnly = openSync(join(String(dir), "output"), "r");
  try {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", "await Bun.$`cat; ${process.execPath} count.js`"],
      env: builtinEnv,
      cwd: String(dir),
      stdin: Bun.file(join(String(dir), "input")),
      stdout: readOnly,
      stderr: "pipe",
    });
    expect(await proc.stderr.text()).toBe("true\n");
    expect(await proc.exited).toBe(0);
  } finally {
    closeSync(readOnly);
  }
});

describe.concurrent("cat (builtin) reads files", () => {
  const big = Buffer.alloc(3_000_000, "a line\n").toString();
  const files = { "digits": "0123456789", "empty": "", "big": big };
  const run = async (script: string, quiet: boolean, stdin: string) => {
    using dir = tempDir("shell-cat-files", files);
    const command = `const r = await Bun.$\`\${{ raw: ${JSON.stringify(script)} }}\`.nothrow()`;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        (quiet ? `${command}.quiet(); await Bun.write(Bun.stdout, r.stdout);` : `${command};`) +
          "process.exit(r.exitCode);",
      ],
      env: builtinEnv,
      cwd: String(dir),
      stdin: stdin ? Bun.file(join(String(dir), stdin)) : "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  };

  const cases: [script: string, expected: string, stdin?: string][] = [
    ["cat digits", files.digits],
    ["cat < digits", files.digits],
    ["cat empty", ""],
    ["cat < empty; echo after", "after\n"],
    ["cat digits empty digits", files.digits + files.digits],
    ["cat big", big],
    ["cat < big", big],
    ["cat < big | cat", big],
    ["cat digits > out; cat < out; cat < out", files.digits + files.digits],
    ["echo $(cat < digits)", files.digits + "\n"],
    ["cat; echo; cat", files.digits + "\n", "digits"],
    ["cat", big, "big"],
    [Buffer.alloc(13 * 500, "cat < digits;").toString(), Buffer.alloc(10 * 500, files.digits).toString()],
    ...(isWindows ? [] : [["cat < /dev/null; echo after", "after\n"] as [string, string]]),
  ];
  for (const quiet of [true, false]) {
    test.each(cases.map(([script, expected, stdin = ""]) => [script.slice(0, 40), script, expected, stdin] as const))(
      `%s (quiet ${quiet})`,
      async (_, script, expected, stdin) => {
        const { stdout, stderr, exitCode } = await run(script, quiet, stdin);
        expect({ stderr, exitCode, length: stdout.length }).toEqual({
          stderr: "",
          exitCode: 0,
          length: expected.length,
        });
        expect(stdout === expected).toBe(true);
      },
    );
  }
});

test("cat (builtin) reads the part of a file that a slice stands for", async () => {
  using dir = tempDir("shell-cat-slice", { "digits": "0123456789" });
  const script = `
    const digits = Bun.file("digits");
    const missing = Bun.file("missing").slice(1, 2);
    const { stderr, exitCode } = await Bun.$\`cat < \${missing}\`.nothrow().quiet();
    console.log(await Bun.$\`cat < \${digits.slice(2, 5)}\`.text(), await Bun.$\`cat \${digits.slice(2, 5)}\`.text(), stderr.toString(), exitCode);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: builtinEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  expect(await proc.stdout.text()).toBe("234 0123456789 bun: No such file or directory: missing 1\n");
  expect(await proc.exited).toBe(0);
});
