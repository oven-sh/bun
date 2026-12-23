// Correctness guard for the bun_internal_modules_data blob layout
// (src/codegen/bundle-modules.ts + bundle-functions.ts): the WebCoreJSBuiltins
// function sources sit at offset 0, internal module sources follow at generated
// offsets. A wrong offset or length here surfaces as a SyntaxError when JSC
// parses a module or a @-intrinsic builtin function from the blob.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, isWindows, tempDir } from "harness";
import { chmodSync, closeSync, cpSync, fstatSync, openSync, readSync, writeSync } from "node:fs";
import { join } from "node:path";

test("internal JS builtin function and module sources parse from the linked blob", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        // WebCoreJSBuiltins path: ReadableStream's reader/pipe machinery is all @-intrinsic
        // builtin functions whose source sits at the start of the blob.
        const { readable, writable } = new TransformStream({ transform: (c, ctl) => ctl.enqueue(c) });
        const w = writable.getWriter();
        w.write("blob-ok");
        w.close();
        const [r] = await Promise.all([readable.getReader().read()]);

        // InternalModuleRegistry path: each module's source is a span at a known
        // offset into the same blob (release) or read from disk (debug).
        const assert = require("node:assert");
        assert.strictEqual(require("node:util").format("%s", r.value), "blob-ok");
        assert.strictEqual(require("node:path").posix.join("a", "b"), "a/b");
        require("node:stream");
        require("node:http");

        console.log(r.value);
      `,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: "blob-ok", stderr: "", exitCode: 0 });
});

// Returns the builtins section header's offset in a bun executable. Reads in chunks because a debug build is 800 MB.
function findBuiltinsHeader(fd: number) {
  const magic = "BUNBLTNS";
  const chunk = Buffer.alloc(16 * 1024 * 1024 + 48);
  const size = fstatSync(fd).size;
  for (let start = 0; start < size; start += chunk.length - 48) {
    const bytes = chunk.subarray(0, readSync(fd, chunk, 0, chunk.length, start));
    for (let at = bytes.indexOf(magic); at !== -1 && at + 48 <= bytes.length; at = bytes.indexOf(magic, at + 1)) {
      // The magic also appears as a constant in the code that reads the section, so check the header's modulesOffset.
      if (bytes.readUInt32LE(at + 20) === 48) return start + at;
    }
  }
  throw new Error("no builtins section in " + bunExe());
}

function readModules() {
  const fd = openSync(bunExe(), "r");
  try {
    const start = findBuiltinsHeader(fd);
    const header = Buffer.alloc(48);
    readSync(fd, header, 0, header.length, start);
    const [count, dataOffset, dataLength] = [16, 32, 36].map(at => header.readUInt32LE(at));
    const section = Buffer.alloc(dataOffset + dataLength);
    readSync(fd, section, 0, section.length, start);
    const spanAt = (at: number) =>
      section.subarray(dataOffset + section.readUInt32LE(at)).toString("latin1", 0, section.readUInt32LE(at + 4));
    return Array.from({ length: count }, (_, id) => {
      const code = spanAt(48 + id * 24 + 16);
      const offset = start + dataOffset + section.readUInt32LE(48 + id * 24 + 16);
      return { name: spanAt(48 + id * 24), code, offset, isCompressed: code.startsWith("\x28\xb5\x2f\xfd") };
    });
  } finally {
    closeSync(fd);
  }
}

test("commonly used modules load nothing that is compressed", () => {
  const modules = readModules();
  expect(modules.some(each => each.isCompressed)).toBe(!isDebug);
  const common =
    /^node:(assert|async_hooks|child_process|crypto|dns|events|fs|http[2s]?|net|os|path|perf_hooks|readline|stream|timers|tls|tty|url|util|vm|worker_threads|zlib)(\/promises)?$/;
  const loaded = new Set(modules.filter(({ name }) => common.test(name) || name === "internal:console/global"));
  for (const { code } of loaded) {
    // An indented require() is in a function, or behind a condition.
    const topLevel = code.replace(/^ .*/gm, "");
    for (const [, id] of topLevel.matchAll(/internalModuleRegistry, ?(\d+)/g)) {
      if (Number(id) < modules.length) loaded.add(modules[Number(id)]);
    }
  }
  expect([...loaded].map(each => each.name)).toContain("internal:streams/readable");
  expect([...loaded].filter(each => each.isCompressed).map(each => each.name)).toEqual([]);
});

test("--compile --bytecode compiles the compressed modules of another executable", async () => {
  expect(readModules().find(each => each.name === "node:test")!.isCompressed).toBe(!isDebug);
  using dir = tempDir("builtins-compressed", {
    "app.js": `import { mock } from "node:test";
import { internalModulesCompiledFromSource } from "bun:internal-for-testing";
console.log(JSON.stringify({ answer: mock.fn(() => 42)(), fromSource: internalModulesCompiledFromSource() }));`,
  });
  const outfile = join(String(dir), isWindows ? "out.exe" : "out");
  const flags = ["--compile", "--bytecode", "--format=esm", `--compile-executable-path=${bunExe()}`];
  await using build = Bun.spawn({
    cmd: [bunExe(), "build", ...flags, "app.js", "--outfile", outfile],
    env: bunEnv,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [buildStderr, buildExitCode] = await Promise.all([build.stderr.text(), build.exited]);
  expect({ stderr: buildExitCode === 0 ? "" : buildStderr, exitCode: buildExitCode }).toEqual({
    stderr: "",
    exitCode: 0,
  });

  await using proc = Bun.spawn({ cmd: [outfile], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ answer: 42, fromSource: 0 }),
    stderr: "",
    exitCode: 0,
  });
}, 60_000);

// A debug build compresses nothing.
test.skipIf(isDebug)(
  "--compile --bytecode refuses an executable with a damaged compressed module",
  async () => {
    using dir = tempDir("builtins-damaged", { "app.js": `import "node:test";` });
    const target = join(String(dir), isWindows ? "target.exe" : "target");
    cpSync(bunExe(), target);
    chmodSync(target, 0o755);
    const fd = openSync(target, "r+");
    try {
      const { offset } = readModules().find(each => each.name === "node:test")!;
      writeSync(fd, Buffer.alloc(16, 0xff), 0, 16, offset + 4);
    } finally {
      closeSync(fd);
    }

    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", "--bytecode", `--compile-executable-path=${target}`, "app.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([build.stderr.text(), build.exited]);
    expect(stderr).toMatch(/failed to read the builtin modules of the executable for '.*': InvalidBuiltinsSection/);
    expect(exitCode).toBe(1);
  },
  60_000,
);

// JavaScriptCore crashes on a private name (`@name`) that it doesn't define.
test("--compile --bytecode skips internal modules when the target has a different engine stamp", async () => {
  using dir = tempDir("builtins-engine-stamp", {
    "app.js": `import os from "node:os";
import { internalModulesLoadedFromBytecode } from "bun:internal-for-testing";
console.log(JSON.stringify({ eol: os.EOL, fromBytecode: internalModulesLoadedFromBytecode() }));`,
  });
  const target = join(String(dir), isWindows ? "target.exe" : "target");
  cpSync(bunExe(), target);
  chmodSync(target, 0o755);
  const fd = openSync(target, "r+");
  try {
    const engineStampAt = findBuiltinsHeader(fd) + 40;
    const stamp = Buffer.alloc(4);
    readSync(fd, stamp, 0, 4, engineStampAt);
    stamp[0] ^= 1;
    writeSync(fd, stamp, 0, 4, engineStampAt);
  } finally {
    closeSync(fd);
  }

  const outfile = join(String(dir), isWindows ? "out.exe" : "out");
  await using build = Bun.spawn({
    cmd: [
      bunExe(),
      "build",
      "--compile",
      "--bytecode",
      "--format=esm",
      `--compile-executable-path=${target}`,
      "app.js",
      "--outfile",
      outfile,
    ],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [, buildStderr, buildExitCode] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
  expect({ stderr: buildExitCode === 0 ? "" : buildStderr, exitCode: buildExitCode }).toEqual({
    stderr: "",
    exitCode: 0,
  });

  await using proc = Bun.spawn({ cmd: [outfile], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ eol: isWindows ? "\r\n" : "\n", fromBytecode: 0 }),
    stderr: "",
    exitCode: 0,
  });
}, 60_000);
