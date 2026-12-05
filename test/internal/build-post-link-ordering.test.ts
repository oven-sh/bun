/**
 * Regression tests for ninja ordering of post-link steps (strip, smoke test,
 * dsymutil) in scripts/build/bun.ts.
 *
 * The smoke_test and dsymutil rule commands are wrapped through
 * `cfg.jsRuntime` (= process.execPath). When `bun` on PATH resolves inside the
 * build directory, that path is the strip output itself (build/release/bun),
 * and without an ordering edge ninja will run strip and the wrapper exec
 * concurrently, failing with "Permission denied" on the half-written file.
 *
 * These exercise the ninja-emission logic only (no compiler or ninja needed),
 * so they run on every host.
 */
import { describe, expect, test } from "bun:test";
import { isMacOS, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { binaryChecksWarnOnly, emitPostLink } from "../../scripts/build/bun.ts";
import { resolveConfig, type Config, type PartialConfig, type Toolchain } from "../../scripts/build/config.ts";
import { Ninja } from "../../scripts/build/ninja.ts";
import { quote } from "../../scripts/build/shell.ts";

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

/** Find one build-edge line in the generated ninja text (continuations unwrapped). */
/**
 * The `build` line for `rule`, with the absolute-path alias Ninja.build()
 * declares for every build-dir output (`| /abs/build/<out>`) folded away so
 * the expectations read as `build <out>: <rule> <ins>`.
 */
function buildEdge(ninja: string, rule: string): string {
  const flat = ninja.replace(/ \$\n +/g, " ");
  const line = flat.split("\n").find(l => l.startsWith("build ") && l.includes(`: ${rule} `));
  if (line === undefined) throw new Error(`no '${rule}' edge in ninja output:\n${ninja}`);
  return line.replace(new RegExp(` \\| \\S+(?=: ${rule} )`), "");
}

describe("emitPostLink ninja ordering", () => {
  test.each([
    ["21.1.8", "22.1.8", true],
    ["22.1.8", "22.1.8", false],
    ["23.1.0", "22.1.8", false],
  ] as const)("symbol inspection with clang %s and Rust LLVM %s", (clangVersion, rustLlvmVersion, useRustTools) => {
    using dir = tempDir("build-symbol-tools", {
      "rust/bin/llvm-nm": "",
      "rust/bin/llvm-nm.exe": "",
    });
    const buildDir = String(dir);
    const cfg = hostConfig({ buildType: "Release" }, buildDir);
    cfg.clangVersion = clangVersion;
    cfg.rustLlvmVersion = rustLlvmVersion;
    cfg.rustLld = join(buildDir, "rust", "bin", "gcc-ld", "ld.lld");
    cfg.ld = join(buildDir, "apple", "ld");
    const n = new Ninja({ buildDir });
    const exe = resolve(buildDir, `bun-profile${cfg.exeSuffix}`);
    emitPostLink(n, cfg, exe, "bun-profile", [], [exe + ".o"]);

    const nm = useRustTools ? join(buildDir, "rust", "bin", `llvm-nm${cfg.host.exeSuffix}`) : cfg.nm!;
    expect(n.toString()).toContain(`duplicates ${quote(nm, cfg.windows)} `);
  });

  test("release smoke_test is ordered after strip", () => {
    using dir = tempDir("build-post-link", {});
    const buildDir = String(dir);
    const cfg = hostConfig({ buildType: "Release" }, buildDir);
    expect(cfg.canRunOnHost).toBe(true);

    const n = new Ninja({ buildDir });
    const exe = resolve(buildDir, `bun-profile${cfg.exeSuffix}`);
    const { strippedExe } = emitPostLink(n, cfg, exe, "bun-profile", [], [exe + ".o"]);
    const out = n.toString();

    expect(strippedExe).toBe(resolve(buildDir, `bun${cfg.exeSuffix}`));
    // strip writes `bun`; the smoke_test wrapper execs cfg.jsRuntime
    // (= `bun` here). Without `|| bun` ninja schedules them concurrently
    // and the wrapper sees a half-written file.
    expect(buildEdge(out, "smoke_test")).toBe(
      `build bun-profile.smoke-test-passed: smoke_test bun-profile${cfg.exeSuffix} || bun${cfg.exeSuffix}`,
    );
    // A Windows target has nothing to strip: its `bun` is a copy.
    const strip = cfg.windows ? "copy_exe" : "strip";
    const scan = cfg.linux || cfg.freebsd ? " |@ bun.binary-verified" : "";
    expect(buildEdge(out, strip)).toBe(`build bun${cfg.exeSuffix}: ${strip} bun-profile${cfg.exeSuffix}${scan}`);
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
      const n = new Ninja({ buildDir });
      const exe = resolve(buildDir, "bun-profile");
      const { strippedExe } = emitPostLink(n, cfg, exe, "bun-profile", [], [exe + ".o"]);
      const out = n.toString().replace(/ \$\n +/g, " ");

      expect(buildEdge(out, "strip")).toEndWith(" |@ bun.binary-verified");
      expect(buildEdge(out, "stripped_verify")).toStartWith("build bun.binary-verified: stripped_verify bun | ");
      expect(buildEdge(out, "phony")).toContain(" bun.binary-verified");
      expect(/^rule stripped_verify\n  command = (.*)$/m.exec(out)![1]!.includes("--warn-only")).toBe(!ci);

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
      const n = new Ninja({ buildDir });
      const exe = resolve(buildDir, `bun-profile${cfg.exeSuffix}`);
      emitPostLink(n, cfg, exe, "bun-profile", [], [exe + ".o"]);
      const out = n.toString().replace(/ \$\n +/g, " ");
      const command = (rule: string) => new RegExp(`^rule ${rule}\\n  command = (.*)$`, "m").exec(out)![1]!;
      const verify = command("binary_verify");
      const duplicates = command("duplicate_symbols");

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

  test("debug smoke_test has no strip dep (nothing to order against)", () => {
    using dir = tempDir("build-post-link", {});
    const buildDir = String(dir);
    const cfg = hostConfig({ buildType: "Debug", assertions: true }, buildDir);

    const n = new Ninja({ buildDir });
    const exe = resolve(buildDir, `bun-debug${cfg.exeSuffix}`);
    const { strippedExe, dsym } = emitPostLink(n, cfg, exe, "bun-debug", [], [exe + ".o"]);
    const out = n.toString();

    expect({ strippedExe, dsym }).toEqual({ strippedExe: undefined, dsym: undefined });
    expect(buildEdge(out, "smoke_test")).toBe(
      `build bun-debug.smoke-test-passed: smoke_test bun-debug${cfg.exeSuffix}`,
    );
    expect(buildEdge(out, "phony")).toBe(`build bun: phony bun-debug${cfg.exeSuffix}`);
  });

  // Cross-config path only: on macOS, resolveConfig({ os: "darwin" }) probes
  // xcode-select for the real SDK, which belongs to the native test above.
  // The ordering logic is identical to the smoke_test case.
  test.skipIf(isMacOS)("darwin release dsymutil is ordered after strip", () => {
    using dir = tempDir("build-post-link", {});
    const buildDir = String(dir);
    const cfg = resolveConfig({ os: "darwin", arch: "aarch64", buildType: "Release", buildDir }, mockToolchain());
    expect(cfg.canRunOnHost).toBe(false);

    const n = new Ninja({ buildDir });
    const exe = resolve(buildDir, "bun-profile");
    const { dsym } = emitPostLink(n, cfg, exe, "bun-profile", [], [exe + ".o"]);
    const out = n.toString();

    expect(dsym).toBe(resolve(buildDir, "bun-profile.dSYM"));
    expect(buildEdge(out, "dsymutil")).toBe("build bun-profile.dSYM: dsymutil bun-profile || bun");
    // Cross-compile: smoke_test short-circuits to a `check` phony (the
    // binary can't run on this host), so the strip race can't happen there;
    // the static scans (verify-binary, duplicate
    // definitions) run on any host.
    expect(buildEdge(out, "phony")).toBe(
      "build check: phony bun-profile bun-profile.binary-verified bun-profile.duplicate-symbols-checked",
    );
  });
});
