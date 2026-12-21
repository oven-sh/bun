import { $ } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isMacOS, isPosix, isRoot, isWindows, tempDir } from "harness";
import { once } from "node:events";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, symlinkSync } from "node:fs";
import net from "node:net";
import { devNull } from "node:os";
import { join } from "node:path";

const echo = [bunExe(), "-e", "process.stdin.pipe(process.stdout)"];

const forms: [string, (path: string) => any][] = [
  ["Bun.file()", path => Bun.file(path)],
  ["its stream", path => Bun.file(path).stream()],
  ["a Response", path => new Response(Bun.file(path))],
  ["the body of a Response", path => new Response(Bun.file(path)).body],
  ["a slice", path => Bun.file(path).slice(0, 4)],
];
const ways: [string, (options: any) => unknown][] = [
  ["spawn", options => Bun.spawn(options)],
  ["spawnSync", options => Bun.spawnSync(options)],
];

function thrownBy(fn: () => unknown) {
  try {
    fn();
  } catch (error: any) {
    return { code: error.code, path: error.path };
  }
}

async function output(stdin: any) {
  await using proc = Bun.spawn({ cmd: echo, env: bunEnv, stdin, stdout: "pipe", stderr: "inherit" });
  const [text, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  return { text, exitCode };
}

describe.each(ways)("%s", (_, spawn) => {
  describe.each(forms)("with %s as stdin", (_, stdin) => {
    test("throws ENOENT for a file that does not exist, and does not create it", () => {
      using dir = tempDir("spawn-stdin-file", {});
      const path = join(String(dir), "missing");
      expect(thrownBy(() => spawn({ cmd: echo, env: bunEnv, stdin: stdin(path) }))).toEqual({ code: "ENOENT", path });
      expect(existsSync(path)).toBe(false);
    });

    test("throws EISDIR for a directory", () => {
      using dir = tempDir("spawn-stdin-file", {});
      const path = join(String(dir), "folder");
      mkdirSync(path);
      expect(thrownBy(() => spawn({ cmd: echo, env: bunEnv, stdin: stdin(path) }))).toEqual({ code: "EISDIR", path });
    });

    test.skipIf(isWindows || isRoot)("throws EACCES for a file that may not be read", () => {
      using dir = tempDir("spawn-stdin-file", { secret: "text" });
      const path = join(String(dir), "secret");
      chmodSync(path, 0);
      expect(thrownBy(() => spawn({ cmd: echo, env: bunEnv, stdin: stdin(path) }))).toEqual({ code: "EACCES", path });
    });
  });

  test.if(isPosix)("throws ENOENT for a link to a file that does not exist", () => {
    using dir = tempDir("spawn-stdin-file", {});
    const path = join(String(dir), "link");
    symlinkSync(join(String(dir), "missing"), path);
    expect(thrownBy(() => spawn({ cmd: echo, env: bunEnv, stdin: Bun.file(path) }))?.code).toBe("ENOENT");
    expect(existsSync(join(String(dir), "missing"))).toBe(false);
  });

  test("does not create a file that is both stdin and stdout", () => {
    using dir = tempDir("spawn-stdin-file", {});
    const path = join(String(dir), "missing");
    const file = Bun.file(path);
    const thrown = thrownBy(() => spawn({ cmd: echo, env: bunEnv, stdin: file, stdout: file }));
    expect(thrown).toEqual({ code: "ENOENT", path });
    expect(existsSync(path)).toBe(false);
  });

  test("does not touch the file for stdout if the one for stdin does not exist", () => {
    using dir = tempDir("spawn-stdin-file", { out: "kept" });
    const [missing, out] = ["missing", "out"].map(name => join(String(dir), name));
    const options = { cmd: echo, env: bunEnv, stdin: Bun.file(missing), stdout: Bun.file(out) };
    expect(thrownBy(() => spawn(options))).toEqual({ code: "ENOENT", path: missing });
    expect(readFileSync(out, "utf8")).toBe("kept");
  });
});

test("the files for stdout and stderr are created", async () => {
  using dir = tempDir("spawn-stdin-file", { in: "text" });
  const [input, out, err] = ["in", "out", "err"].map(name => join(String(dir), name));
  const stdio: any = [Bun.file(input), Bun.file(out), Bun.file(err)];
  expect(await Bun.spawn({ cmd: echo, env: bunEnv, stdio }).exited).toBe(0);
  expect([out, err].map(path => readFileSync(path, "utf8"))).toEqual(["text", ""]);
});

test("the null device, an empty file and a descriptor are read as before", async () => {
  using dir = tempDir("spawn-stdin-file", { in: "text", empty: "" });
  const fd = openSync(join(String(dir), "in"), "r");
  try {
    expect(await output(Bun.file(devNull))).toEqual({ text: "", exitCode: 0 });
    expect(await output(Bun.file(join(String(dir), "empty")))).toEqual({ text: "", exitCode: 0 });
    expect(await output(Bun.file(fd))).toEqual({ text: "text", exitCode: 0 });
  } finally {
    closeSync(fd);
  }
});

// macOS and Windows open the file before the child is in its own directory.
const whatIsRead = isMacOS || isWindows ? ["parent", "parent", "ENOENT"] : ["child", "ENOENT", "child"];
test.each(["spawn", "spawnSync"])("%s finds a relative path in the folder where the file is opened", async way => {
  using dir = tempDir("spawn-stdin-file", {
    both: "parent",
    parent: "parent",
    sub: { both: "child", child: "child" },
  });
  const script = `
    const read = async name => {
      try {
        const options = { cwd: "sub", stdin: Bun.file(name), stdout: "pipe", stderr: "inherit" };
        const { stdout } = Bun.${way}([process.execPath, "-e", "process.stdin.pipe(process.stdout)"], options);
        return await new Response(stdout).text();
      } catch (error) {
        return error.code;
      }
    };
    console.log(JSON.stringify([await read("both"), await read("parent"), await read("child")]));
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, cwd: String(dir), stderr: "inherit" });
  expect(JSON.parse(await proc.stdout.text())).toEqual(whatIsRead);
  expect(await proc.exited).toBe(0);
});

test.if(isPosix)("the error for a cwd that does not exist names it", () => {
  using dir = tempDir("spawn-stdin-file", {});
  const cwd = join(String(dir), "missing");
  const options = { cmd: echo, env: bunEnv, cwd, stdin: Bun.file("file") };
  expect(thrownBy(() => Bun.spawn(options))).toEqual({ code: "ENOENT", path: cwd });
});

test.if(isPosix)("a FIFO is only opened by the process", async () => {
  using dir = tempDir("spawn-stdin-file", {});
  const path = join(String(dir), "fifo");
  expect(Bun.spawnSync(["mkfifo", path]).exitCode).toBe(0);
  // The shell waits until somebody reads, and its text would be lost if that were not the process.
  await using writer = Bun.spawn({ cmd: ["sh", "-c", 'echo text > "$0"', path], env: bunEnv });
  expect(await output(Bun.file(path))).toEqual({ text: "text\n", exitCode: 0 });
  expect(await writer.exited).toBe(0);
});

test.if(isWindows)("a named pipe is connected to once", async () => {
  const path = "\\\\.\\pipe\\bun-test-" + crypto.randomUUID();
  let connections = 0;
  await using server = net.createServer(socket => {
    connections++;
    socket.on("error", () => {});
    socket.end("text");
  });
  server.listen(path);
  await once(server, "listening");
  expect(await output(Bun.file(path))).toEqual({ text: "text", exitCode: 0 });
  expect(connections).toBe(1);
});

test.if(isPosix)("/dev/stdin is the stdin of this process", async () => {
  const script = `
    const child = Bun.spawn({ cmd: ["cat"], stdin: Bun.file("/dev/stdin"), stdout: "inherit" });
    process.exit(await child.exited);
  `;
  const proc = Bun.spawnSync({
    cmd: ["sh", "-c", 'echo text | "$0" -e "$1"', bunExe(), script],
    env: bunEnv,
    stderr: "inherit",
  });
  expect(String(proc.stdout)).toBe("text\n");
  expect(proc.exitCode).toBe(0);
});

describe("$", () => {
  test.each([
    ["a path", (path: string) => path],
    ["Bun.file()", (path: string) => Bun.file(path)],
    ["a Response", (path: string) => new Response(Bun.file(path))],
  ])("< %s fails for a file that does not exist, and does not create it", async (_, input) => {
    using dir = tempDir("spawn-stdin-file", {});
    const path = join(String(dir), "missing");
    const { stdout, stderr, exitCode } = await $`${bunExe()} -e "" < ${input(path)}`.env(bunEnv).nothrow().quiet();
    expect(String(stderr).trim()).toBe(`bun: No such file or directory: ${path}`);
    expect(String(stdout)).toBe("");
    expect(exitCode).toBe(1);
    expect(existsSync(path)).toBe(false);
  });
});
