/**
 * Regression tests for the ordering of post-link steps in scripts/build/bun.ts.
 *
 * The scans run with `cfg.jsRuntime` (= process.execPath). When `bun` on PATH
 * resolves inside the build directory, that path is the strip output itself
 * (build/release/bun), and without an ordering edge they run while strip does,
 * failing with "Permission denied" on the half-written file.
 *
 * These only look at the graph (no compiler needed), so they run on every host.
 */
import { describe, expect, test } from "bun:test";
import { isMacOS, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { binaryChecksWarnOnly, emitPostLink } from "../../scripts/build/bun.ts";
import { resolveConfig, type Config, type PartialConfig, type Toolchain } from "../../scripts/build/config.ts";
import { Graph } from "../../scripts/build/graph.ts";

/** A fully-populated fake toolchain; resolveConfig never spawns any of these. */
function mockToolchain(overrides: Partial<Toolchain> = {}): Toolchain {
  return {
    cc: "/fake/llvm/bin/clang",
    cxx: "/fake/llvm/bin/clang++",
    hostCc: undefined,
    hostCxx: undefined,
    clangVersion: "23.1.1",
    clangResourceDir: "/fake/llvm/lib/clang/23",
    ar: "/fake/llvm/bin/llvm-ar",
    ld: "/fake/llvm/bin/ld.lld",
    ld64Lld: "/fake/llvm/bin/ld64.lld",
    rustLlvmVersion: "23.1.1",
    rustSysroot: undefined,
    rustHostTriple: undefined,
    strip: "/fake/bin/strip",
    llvmStrip: "/fake/llvm/bin/llvm-strip",
    nm: "/fake/llvm/bin/llvm-nm",
    readobj: "/fake/llvm/bin/llvm-readobj",
    objdump: "/fake/llvm/bin/llvm-objdump",
    cxxfilt: "/fake/llvm/bin/llvm-cxxfilt",
    dsymutil: "/fake/llvm/bin/dsymutil",
    bun: "/fake/bin/bun",
    jsRuntime: "/fake/bin/bun",
    esbuild: "/fake/bin/esbuild",
    ccache: undefined,
    cmake: "/fake/bin/cmake",
    cargo: undefined,
    cargoHome: undefined,
    rustupHome: undefined,
    msvcLinker: undefined,
    rc: undefined,
    nasm: undefined,
    ...overrides,
  };
}

/**
 * Resolve a host-targeted config: no os/arch override, so `canRunOnHost` is
 * true and the smoke_test rule emits the real edge (not the phony short-circuit).
 */
function hostConfig(partial: PartialConfig, buildDir: string): Config {
  return resolveConfig(
    { buildDir, ...partial },
    // jsRuntime = the strip output: what resolveToolchain() produces when
    // `bun` on PATH resolves into build/release/.
    mockToolchain({ jsRuntime: join(buildDir, "bun") }),
  );
}

/** The first edge of `rule`, with paths from the build directory. */
function edgeOf(n: Graph, rule: string) {
  const edge = n.edges.find(edge => edge.rule === rule)!;
  const rel = (paths: string[]) => paths.map(path => n.rel(path));
  return {
    outputs: rel(edge.outputs),
    inputs: rel(edge.inputs),
    orderOnly: rel(edge.orderOnlyInputs),
    validations: rel(edge.validations),
  };
}

const commandOf = (n: Graph, rule: string) => n.command(n.edges.find(edge => edge.rule === rule)!);

/** Every command that runs `cfg.jsRuntime` has `stripped` among its inputs, and there are such commands. */
function expectOrderedAfter(n: Graph, cfg: Config, stripped: string): void {
  const withRuntime = n.edges.filter(edge => edge.rule !== "phony" && n.command(edge).startsWith(cfg.jsRuntime + " "));
  expect(withRuntime.map(edge => edge.rule)).toEqual(expect.arrayContaining(["binary_verify", "duplicate_symbols"]));
  const unordered = withRuntime.filter(edge => ![...edge.inputs, ...edge.orderOnlyInputs].includes(stripped));
  expect(unordered.map(edge => edge.rule)).toEqual([]);
}

describe("emitPostLink ordering", () => {
  test("what runs with the runtime that strip may be writing is ordered after strip", () => {
    using dir = tempDir("build-post-link", {});
    const buildDir = String(dir);
    const cfg = hostConfig({ buildType: "Release" }, buildDir);
    expect(cfg.canRunOnHost).toBe(true);

    const n = new Graph({ buildDir });
    const exe = resolve(buildDir, `bun-profile${cfg.exeSuffix}`);
    const { strippedExe } = emitPostLink(n, cfg, exe, "bun-profile", [], [exe + ".o"]);

    expect(strippedExe).toBe(resolve(buildDir, `bun${cfg.exeSuffix}`));
    expectOrderedAfter(n, cfg, strippedExe!);
    expect(edgeOf(n, "smoke_test")).toEqual({
      outputs: ["bun-profile.smoke-test-passed"],
      inputs: [`bun-profile${cfg.exeSuffix}`],
      orderOnly: [],
      validations: [],
    });
    // A Windows target has nothing to strip: its `bun` is a copy.
    expect(edgeOf(n, cfg.windows ? "copy_exe" : "strip")).toEqual({
      outputs: [`bun${cfg.exeSuffix}`],
      inputs: [`bun-profile${cfg.exeSuffix}`],
      orderOnly: [],
      validations: cfg.linux || cfg.freebsd ? ["bun.binary-verified"] : [],
    });
  });

  describe.each([
    ["plain", {}, { type: "EXEC", relro: false, bindNow: false }],
    ["--hardened=on", { hardened: true, webkit: "local" }, { type: "DYN", relro: true, bindNow: true }],
  ] as [string, PartialConfig, object][])("the stripped executable of a %s Linux build", (_name, partial, layout) => {
    test.each([
      ["fails the build in CI", true],
      ["only warns elsewhere", false],
    ])("is scanned whenever it is written, which %s", (_outcome, ci) => {
      using dir = tempDir("build-post-link", {});
      const buildDir = String(dir);
      const cfg = resolveConfig(
        {
          os: "linux",
          arch: "x64",
          abi: "gnu",
          buildType: "Release",
          linuxSysroot: buildDir,
          buildDir,
          ci,
          ...partial,
        },
        mockToolchain(),
      );
      const n = new Graph({ buildDir });
      const exe = resolve(buildDir, "bun-profile");
      const { strippedExe } = emitPostLink(n, cfg, exe, "bun-profile", [], [exe + ".o"]);

      expect(edgeOf(n, "strip").validations).toEqual(["bun.binary-verified"]);
      expect(edgeOf(n, "stripped_verify")).toMatchObject({ outputs: ["bun.binary-verified"], inputs: ["bun"] });
      expect(edgeOf(n, "phony").inputs).toContain("bun.binary-verified");
      expect(commandOf(n, "stripped_verify").includes("--warn-only")).toBe(!ci);

      const spec = JSON.parse(readFileSync(join(buildDir, "bun.verify.json"), "utf8"));
      expect(spec.exe).toBe(strippedExe);
      expect(spec.expect.elf).toEqual({ ...layout, execStack: false, rwxLoad: false, tlsSegment: true });
      for (const needsSymbols of ["staticInitializers", "forbiddenSymbols", "debugInfo"])
        expect(spec.expect).not.toHaveProperty(needsSymbols);
    });
  });

  // `ci` comes from the config alone (resolveConfig never reads the
  // environment for it), so the local rows hold on a CI agent too.
  describe.each([
    ["CI Release", { ci: true, buildType: "Release" }, false],
    ["CI Release with assertions", { ci: true, buildType: "Release", assertions: true }, false],
    // asan: false, because a Debug build defaults to ASan on some hosts and
    // this row is the one that depends on `debug` alone.
    ["CI Debug without ASan", { ci: true, buildType: "Debug", assertions: true, asan: false }, true],
    ["CI ASan", { ci: true, buildType: "Release", asan: true, assertions: true }, true],
    ["local Release", { buildType: "Release" }, true],
    ["local Release with assertions", { buildType: "Release", assertions: true }, true],
    ["local Debug", { buildType: "Debug", assertions: true }, true],
    ["local ASan", { buildType: "Release", asan: true, assertions: true }, true],
  ] as [string, PartialConfig, boolean][])("the static scans of a %s build", (_name, partial, warnOnly) => {
    test(warnOnly ? "only warn" : "fail the build", () => {
      using dir = tempDir("build-post-link", {});
      const buildDir = String(dir);
      const cfg = hostConfig(partial, buildDir);
      const n = new Graph({ buildDir });
      const exe = resolve(buildDir, `bun-profile${cfg.exeSuffix}`);
      emitPostLink(n, cfg, exe, "bun-profile", [], [exe + ".o"]);
      const verify = commandOf(n, "binary_verify");
      const duplicates = commandOf(n, "duplicate_symbols");

      expect(binaryChecksWarnOnly(cfg)).toBe(warnOnly);
      if (warnOnly) {
        expect(verify).toContain("verify-binary.ts --warn-only binary ");
        expect(duplicates).toContain("verify-binary.ts --warn-only duplicates ");
      } else {
        expect(verify).not.toContain("--warn-only");
        expect(duplicates).not.toContain("--warn-only");
      }
    });
  });

  test("a debug build has no strip (nothing to order against)", () => {
    using dir = tempDir("build-post-link", {});
    const buildDir = String(dir);
    const cfg = hostConfig({ buildType: "Debug", assertions: true }, buildDir);

    const n = new Graph({ buildDir });
    const exe = resolve(buildDir, `bun-debug${cfg.exeSuffix}`);
    const { strippedExe, dsym } = emitPostLink(n, cfg, exe, "bun-debug", [], [exe + ".o"]);

    expect({ strippedExe, dsym }).toEqual({ strippedExe: undefined, dsym: undefined });
    expect(edgeOf(n, "smoke_test")).toEqual({
      outputs: ["bun-debug.smoke-test-passed"],
      inputs: [`bun-debug${cfg.exeSuffix}`],
      orderOnly: [],
      validations: [],
    });
    expect(edgeOf(n, "phony")).toMatchObject({ outputs: ["bun"], inputs: [`bun-debug${cfg.exeSuffix}`] });
  });

  // Cross-config path only: on macOS, resolveConfig({ os: "darwin" }) probes
  // xcode-select for the real SDK, which belongs to the native test above.
  test.skipIf(isMacOS)("a darwin release build orders them the same way, and makes a .dSYM", () => {
    using dir = tempDir("build-post-link", {});
    const buildDir = String(dir);
    const cfg = resolveConfig({ os: "darwin", arch: "aarch64", buildType: "Release", buildDir }, mockToolchain());
    expect(cfg.canRunOnHost).toBe(false);

    const n = new Graph({ buildDir });
    const exe = resolve(buildDir, "bun-profile");
    const { dsym, strippedExe } = emitPostLink(n, cfg, exe, "bun-profile", [], [exe + ".o"]);

    expect(dsym).toBe(resolve(buildDir, "bun-profile.dSYM"));
    expect(edgeOf(n, "dsymutil")).toEqual({
      outputs: ["bun-profile.dSYM"],
      inputs: ["bun-profile"],
      orderOnly: [],
      validations: [],
    });
    expectOrderedAfter(n, cfg, strippedExe!);
    // Cross-compile: smoke_test short-circuits to a `check` phony (the
    // binary can't run on this host); the static scans (verify-binary,
    // duplicate definitions) run on any host.
    expect(edgeOf(n, "phony")).toMatchObject({
      outputs: ["check"],
      inputs: ["bun-profile", "bun-profile.binary-verified", "bun-profile.duplicate-symbols-checked"],
    });
  });
});
