// Runs alone: macOS checks new executables one at a time, and these scripts waited over 30 seconds behind those of other files.
/**
 * The build directory's tool identity files (scripts/build/tools.ts).
 *
 * A command names a tool by path, so a compiler replaced behind a stable path (a package manager's `current` link)
 * leaves every command line unchanged and the old compiler's objects in place. Each file records what one tool
 * says it is; an edge takes the files of the tools it runs as inputs.
 */
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { chmodSync, existsSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import { pins } from "../../scripts/build/ci-images/spec.ts";
import { cc, cxx, link, nasm } from "../../scripts/build/compile.ts";
import type { Config } from "../../scripts/build/config.ts";
import { Graph } from "../../scripts/build/graph.ts";
import { type IdentifiedTool, toolIdentities, toolIdentity, toolIdentityFile } from "../../scripts/build/tools.ts";

/** A stand-in tool: answers `--version` the way the real one does. */
const tool = (...lines: string[]) => `#!/bin/sh\n${lines.map(l => `echo '${l}'`).join("\n")}\n`;

// The stand-ins are shell scripts; on Windows a tool has to be an .exe.
test.skipIf(isWindows)("a tool's identity is the line of its --version output that carries the version", () => {
  using dir = tempDir("tool-identity-line", {
    "clang": tool(
      "clang version 23.1.1 (https://github.com/llvm/llvm-project 6dfe1677ab8d)",
      "Target: x86_64-unknown-linux-gnu",
      "InstalledDir: /somewhere/on/this/machine/bin",
    ),
    "llvm-ar": tool("LLVM (http://llvm.org/):", "  LLVM version 23.1.1", "  Optimized build."),
    "silent": tool("usage: silent <file>"),
  });
  for (const name of ["clang", "llvm-ar", "silent"]) chmodSync(join(String(dir), name), 0o755);

  expect(toolIdentity(join(String(dir), "clang"))).toBe(
    "clang version 23.1.1 (https://github.com/llvm/llvm-project 6dfe1677ab8d)",
  );
  expect(toolIdentity(join(String(dir), "llvm-ar"))).toBe("LLVM version 23.1.1");
  expect(() => toolIdentity(join(String(dir), "silent"))).toThrow("Cannot tell which");
  expect(() => toolIdentity(join(String(dir), "missing"))).toThrow("Cannot tell which");
});

test.skipIf(isWindows)("a file changes when its tool's path resolves to another tool, and only then", () => {
  using dir = tempDir("tool-identity", {
    "v21/clang": tool("clang version 21.1.8 (https://github.com/llvm/llvm-project 2078da43e25a)"),
    "v23/clang": tool("clang version 23.1.1 (https://github.com/llvm/llvm-project 6dfe1677ab8d)"),
    "ld.lld": tool("LLD 23.1.1 (compatible with GNU linkers)"),
  });
  const root = String(dir);
  for (const name of ["v21/clang", "v23/clang", "ld.lld"]) chmodSync(join(root, name), 0o755);
  // What an in-place upgrade looks like: the path the build knows stays, what it points at changes.
  const current = join(root, "current");
  symlinkSync(join(root, "v21"), current, "dir");
  const clang = join(current, "clang");
  const cfg = {
    buildDir: join(root, "build"),
    cc: clang,
    cxx: clang,
    hostCc: clang,
    ld: join(root, "ld.lld"),
  } as Config;
  const read = (name: "cc" | "cxx" | "hostCc" | "ld") => readFileSync(toolIdentityFile(cfg, name), "utf8");

  const write = () => {
    const n = new Graph({ buildDir: cfg.buildDir });
    for (const identity of toolIdentities(cfg)) n.file(...identity);
    n.writeFiles();
  };

  write();
  // Nothing of this machine in it: the same tool gives the same file anywhere.
  expect(read("cc")).toBe("clang version 21.1.8 (https://github.com/llvm/llvm-project 2078da43e25a)\n");
  expect(read("cxx")).toBe(read("cc"));
  expect(read("hostCc")).toBe(read("cc"));
  expect(read("ld")).toBe("LLD 23.1.1 (compatible with GNU linkers)\n");
  // No nasm on this platform: no file, and no edge that would name one.
  expect(existsSync(toolIdentityFile(cfg, "nasm"))).toBe(false);

  // Same tools: every file is left alone, so nothing that depends on one rebuilds.
  const written = (["cc", "cxx", "hostCc", "ld"] as const).map(name => statSync(toolIdentityFile(cfg, name)).mtimeMs);
  write();
  expect((["cc", "cxx", "hostCc", "ld"] as const).map(name => statSync(toolIdentityFile(cfg, name)).mtimeMs)).toEqual(
    written,
  );

  rmSync(current);
  symlinkSync(join(root, "v23"), current, "dir");
  write();
  expect(read("cc")).toBe("clang version 23.1.1 (https://github.com/llvm/llvm-project 6dfe1677ab8d)\n");
  // The linker was not replaced: its file is untouched, and what only it produced stays.
  expect(statSync(toolIdentityFile(cfg, "ld")).mtimeMs).toBe(written[3]);
});

test("an edge takes the identity of the tools it runs, and of no other", () => {
  using dir = tempDir("tool-identity-edges", {});
  const buildDir = String(dir);
  const cfg = {
    buildDir,
    cwd: buildDir,
    windows: false,
    objSuffix: ".o",
    exeSuffix: "",
    host: { os: "linux" },
    nasm: "/fake/nasm",
    ld: "/fake/ld.lld",
  } as Config;
  const n = new Graph({ buildDir });
  // Each rule's text names the variables its edges bind, which `n.rule()` checks.
  n.rule("cc", { command: "clang $cflags -c $in -o $out", description: "" });
  n.rule("cxx", { command: "clang++ $cxxflags -c $in -o $out", description: "" });
  n.rule("nasm", { command: "nasm $nasmflags -o $out $in", description: "" });
  n.rule("link", { command: "clang++ $in $lazy $ldflags -o $out", description: "" });
  cc(n, cfg, "a.c", { flags: [] });
  cxx(n, cfg, "b.cpp", { flags: [] });
  nasm(n, cfg, "c.asm", { flags: [] });
  link(n, cfg, "exe", ["obj/a.c.o"], { flags: [], libs: [] });

  const identity = (tool: IdentifiedTool) => toolIdentityFile(cfg, tool);
  const identityFiles = (["cc", "cxx", "hostCc", "nasm", "ld"] as const).map(identity);
  const identitiesOf = (rule: string): string[] =>
    n.edges.find(edge => edge.rule === rule)!.implicitInputs.filter(path => identityFiles.includes(path));
  expect(identitiesOf("cc")).toEqual([identity("cc")]);
  expect(identitiesOf("cxx")).toEqual([identity("cxx")]);
  expect(identitiesOf("nasm")).toEqual([identity("nasm")]);
  expect(identitiesOf("link")).toEqual([identity("cxx"), identity("ld")]);
});

// On a Buildkite agent the tools have to be exactly the ones scripts/build/ci-images/spec.ts pins. Each case is a
// process of its own: BUN_TOOLCHAIN_LLVM is read when tools.ts loads, and the check compares the running Node.js.
test.skipIf(isWindows).concurrent.each([
  { clang: pins.llvm.version, env: {}, says: "accepted" },
  { clang: "23.1.2", env: {}, says: `clang is 23.1.2, and scripts/build/ci-images/spec.ts pins ${pins.llvm.version}` },
  {
    clang: undefined,
    env: {},
    says: `clang is of no known version, and scripts/build/ci-images/spec.ts pins ${pins.llvm.version}`,
  },
  // An explicit LLVM directory is its own pin.
  { clang: "23.1.2", env: { BUN_TOOLCHAIN_LLVM: "/somewhere" }, says: "accepted" },
  {
    clang: pins.llvm.version,
    env: {},
    noCmake: true,
    says: `cmake is missing, and scripts/build/ci-images/spec.ts pins ${pins.cmake.version}`,
  },
])("a CI machine's tools are compared with the pins: $says $env", async ({ clang, env, noCmake, says }) => {
  using dir = tempDir("image-tools", {
    "bun": tool(pins.bun.version),
    "cmake": tool(`cmake version ${pins.cmake.version}`),
  });
  for (const name of ["bun", "cmake"]) chmodSync(join(String(dir), name), 0o755);
  const cmake = noCmake ? undefined : join(String(dir), "cmake");
  const toolchain = { bun: join(String(dir), "bun"), cmake, clangVersion: clang };
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { checkImageTools } = require(${JSON.stringify(join(import.meta.dir, "../../scripts/build/tools.ts"))});
       Object.defineProperty(process.versions, "node", { value: ${JSON.stringify(pins.nodejs.version)} });
       try { checkImageTools(${JSON.stringify(toolchain)}); console.log("accepted"); } catch (e) { console.log(e.message); }`,
    ],
    env: { ...bunEnv, BUN_TOOLCHAIN_LLVM: undefined, ...env },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr }).toEqual({ stdout: says, stderr: "" });
  expect(exitCode).toBe(0);
});

// Under bun, the bun the build runs its subprocesses with (cfg.bun) is the one that runs configure, the same
// binary configure.ts propagates as cfg.jsRuntime. An older install at ~/.bun/bin must not replace it (#48857).
// Under node the install at ~/.bun/bin comes first. Each case is a process of its own: the runtime is read from
// process.versions.bun, and bun's os.homedir() reads HOME (USERPROFILE on Windows) from the environment.
test.concurrent.each([
  { runtime: "bun", bun: "process.execPath" },
  { runtime: "node", bun: "~/.bun/bin" },
])("findBun under $runtime returns $bun", async ({ runtime, bun }) => {
  const exe = isWindows ? "bun.exe" : "bun";
  using dir = tempDir("find-bun-home", { [`.bun/bin/${exe}`]: tool("1.4.2") });
  const userBun = join(String(dir), ".bun", "bin", exe);
  chmodSync(userBun, 0o755);
  const os = isWindows ? "windows" : process.platform;
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { findBun } = require(${JSON.stringify(join(import.meta.dir, "../../scripts/build/tools.ts"))});
       if (${JSON.stringify(runtime)} === "node") Object.defineProperty(process.versions, "bun", { value: undefined });
       const found = findBun(${JSON.stringify(os)});
       console.log(JSON.stringify({
         homedir: require("node:os").homedir(),
         bun: found === process.execPath ? "process.execPath" : found === ${JSON.stringify(userBun)} ? "~/.bun/bin" : found,
       }));`,
    ],
    env: { ...bunEnv, HOME: String(dir), USERPROFILE: String(dir) },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ result: JSON.parse(stdout), stderr }).toEqual({ result: { homedir: String(dir), bun }, stderr: "" });
  expect(exitCode).toBe(0);
});
