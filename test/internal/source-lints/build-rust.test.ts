/**
 * The cargo half of the build (scripts/build/rust.ts), configure-time logic
 * only: nothing here runs cargo.
 *
 * - `allRustTargets` is what `bun run rust:check-all` type-checks and what the
 *   generated .cargo/config.toml gets entries for, so a platform CI builds
 *   that is missing from it is one whose cfg-gated code nothing checks before
 *   the CI build itself. Its source of truth is the build matrix in
 *   .buildkite/ci.ts, which can't be imported (it generates the pipeline on
 *   import), so it is read as text.
 * - The rustflags put the Rust half of the binary on the CPU baseline the C++
 *   half is compiled for (`cpuTargetFlags` in scripts/build/flags.ts).
 * - Under ASAN, the Rust half and the C/C++ half (bun's sources and the deps)
 *   both compile out the fake-stack instrumentation.
 * - clang's LLVM and rustc's LLVM are the same major version, or configure
 *   fails: the link reads LLVM bitcode from both.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  resolveConfig,
  type Abi,
  type Arch,
  type Config,
  type OS,
  type PartialConfig,
  type Toolchain,
} from "../../../scripts/build/config.ts";
import { computeDepFlags, computeFlags, computeTestProgramLtoFlags } from "../../../scripts/build/flags.ts";
import { allRustTargets, cargoBuildInvocation, cargoBuildStdArg, rustTriple } from "../../../scripts/build/rust.ts";

const repoRoot = join(import.meta.dir, "..", "..", "..");

/** A fully-populated fake toolchain; resolveConfig() never spawns any of these. */
const mockToolchain: Toolchain = {
  cc: "/fake/llvm/bin/clang",
  cxx: "/fake/llvm/bin/clang++",
  hostCc: "/fake/llvm/bin/clang",
  hostCxx: "/fake/llvm/bin/clang++",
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
};

/**
 * Resolve a release config for a target the way its CI lane does, with fake
 * sysroots where cross-compiling needs one (nothing stats them at configure
 * time).
 */
function resolve(partial: PartialConfig): Config {
  return resolveConfig({ buildType: "Release", ...partial }, mockToolchain);
}

/** Retarget a resolved config to another linux abi; abi=android needs a real NDK to resolve from scratch. */
function withAbi(cfg: Config, abi: Abi): Config {
  return { ...cfg, abi };
}

describe("allRustTargets", () => {
  test("is exactly the set of triples .buildkite/ci.ts builds", () => {
    const ciScript = readFileSync(join(repoRoot, ".buildkite", "ci.ts"), "utf8");
    const matrix = /^const buildPlatforms: Platform\[\] = \[\n([\s\S]*?)^\];/m.exec(ciScript);
    if (matrix === null) throw new Error("buildPlatforms not found in .buildkite/ci.ts");

    const entries =
      matrix[1]!
        .split("\n")
        .filter(line => !line.trim().startsWith("//"))
        .join("\n")
        .match(/\{[^}]*\}/g) ?? [];
    // CI builds x64 and aarch64 for each of linux, darwin, windows and
    // freebsd; fewer entries than that means the extraction above broke.
    expect(entries.length).toBeGreaterThanOrEqual(8);

    const built = entries.map(entry => {
      const field = (name: string) => new RegExp(`\\b${name}: "([^"]+)"`).exec(entry)?.[1];
      const os = field("os") as OS;
      const arch = field("arch") as Arch;
      // ci.ts passes `--abi=gnu` to the linux builds that don't name an abi.
      const abi = os === "linux" ? ((field("abi") as Abi | undefined) ?? "gnu") : undefined;
      return rustTriple(os, arch, abi);
    });

    const listed: string[] = [...allRustTargets].sort();
    expect(listed).toEqual([...new Set(built)].sort());
  });

  test("rust-toolchain.toml preinstalls std for exactly those triples", () => {
    const { toolchain } = Bun.TOML.parse(readFileSync(join(repoRoot, "rust-toolchain.toml"), "utf8")) as {
      toolchain: { targets: string[] };
    };
    expect([...toolchain.targets].sort()).toEqual([...allRustTargets].sort());
  });

  test("FreeBSD builds std from source on both architectures", () => {
    const freebsdArm64 = cargoBuildInvocation(
      resolve({ os: "freebsd", arch: "aarch64", freebsdSysroot: "/fake", buildType: "Debug" }),
    );
    expect(freebsdArm64.triple).toBe("aarch64-unknown-freebsd");
    expect(freebsdArm64.args).toContain(cargoBuildStdArg);

    const freebsdX64 = cargoBuildInvocation(
      resolve({ os: "freebsd", arch: "x64", freebsdSysroot: "/fake", buildType: "Debug" }),
    );
    expect(freebsdX64.triple).toBe("x86_64-unknown-freebsd");
    expect(freebsdX64.args).toContain(cargoBuildStdArg);
  });
});

describe("build-std feature set", () => {
  /** The `-Zbuild-std*` args, in order: which std gets built and with which features. */
  function buildStdArgs(cfg: Config): string[] {
    return cargoBuildInvocation(cfg).args.filter(arg => arg.startsWith("-Zbuild-std"));
  }

  // Cargo's default is `panic-unwind,backtrace,default`. `backtrace` is std's
  // in-process symbolizer (gimli/addr2line/object/miniz_oxide, ~200 KB on the
  // unix targets); nothing in the binary reads it (the panic hook in
  // bun_crash_handler captures and reports frames itself, and clippy.toml
  // disallows std::backtrace::Backtrace), so shipped builds leave it out.
  const release = [cargoBuildStdArg, "-Zbuild-std-features=panic-unwind,default"];

  test("release builds drop std's `backtrace` feature on every shipped platform family", () => {
    const linuxX64 = resolve({ os: "linux", arch: "x64", abi: "gnu", linuxSysroot: "/fake" });
    expect(buildStdArgs(linuxX64)).toEqual(release);
    expect(buildStdArgs(withAbi(linuxX64, "musl"))).toEqual(release);
    expect(buildStdArgs(withAbi(linuxX64, "android"))).toEqual(release);
    expect(buildStdArgs(resolve({ os: "darwin", arch: "aarch64" }))).toEqual(release);
    expect(buildStdArgs(resolve({ os: "windows", arch: "x64", winsysroot: "/fake" }))).toEqual(release);
    expect(buildStdArgs(resolve({ os: "freebsd", arch: "x64", freebsdSysroot: "/fake" }))).toEqual(release);
    expect(buildStdArgs(resolve({ os: "freebsd", arch: "aarch64", freebsdSysroot: "/fake" }))).toEqual(release);
  });

  test("every other build compiles std too, with cargo's default feature set", () => {
    const linuxX64: PartialConfig = { os: "linux", arch: "x64", abi: "gnu", linuxSysroot: "/fake" };
    // release-asan and debug-asan: std gets the instrumentation.
    expect(buildStdArgs(resolve({ ...linuxX64, asan: true }))).toEqual([cargoBuildStdArg]);
    expect(buildStdArgs(resolve({ ...linuxX64, buildType: "Debug", asan: true }))).toEqual([cargoBuildStdArg]);
    const freebsdArm64: PartialConfig = { os: "freebsd", arch: "aarch64", freebsdSysroot: "/fake", buildType: "Debug" };
    expect(buildStdArgs(resolve(freebsdArm64))).toEqual([cargoBuildStdArg]);
    // A plain debug build: the link takes std's rlibs from the graph like every other crate's, so std is in it.
    expect(buildStdArgs(resolve({ ...linuxX64, buildType: "Debug", asan: false }))).toEqual([cargoBuildStdArg]);
  });
});

describe("CPU baseline", () => {
  /** The rustflags that choose the ISA the build assumes. */
  function cpuFlags(cfg: Config): string[] {
    const rustflags = cargoBuildInvocation(cfg).env.CARGO_ENCODED_RUSTFLAGS!.split("\x1f");
    return rustflags.filter(flag => /^-(Ctarget-cpu|Ctarget-feature|Ztune-cpu|Zllvm-target-feature)=/.test(flag));
  }

  test("arm64 linux, freebsd and windows assume armv8-a+crc with generic tuning, like the C++ side", () => {
    // flags.ts: `-march=armv8-a+crc`. Naming a CPU instead
    // (this used to be `-Ctarget-cpu=cortex-a72`) also assumes that CPU's
    // aes/sha2/pmuv3, which the C++ side doesn't, and gives every Rust
    // function a different feature set from every C++ function, which LLVM's
    // inliner treats as incompatible under cross-language LTO.
    const expected = ["-Ctarget-cpu=generic", "-Ctarget-feature=+crc"];

    const linuxGnu = resolve({ os: "linux", arch: "aarch64", abi: "gnu", linuxSysroot: "/fake" });
    expect(cpuFlags(linuxGnu)).toEqual(expected);
    expect(cpuFlags(withAbi(linuxGnu, "musl"))).toEqual(expected);
    expect(cpuFlags(resolve({ os: "freebsd", arch: "aarch64", freebsdSysroot: "/fake" }))).toEqual(expected);
    // clang-cl spells it `/clang:-march=...`.
    expect(cpuFlags(resolve({ os: "windows", arch: "aarch64", winsysroot: "/fake" }))).toEqual(expected);
  });

  test("arm64 android assumes armv8-a+crc tuned for Cortex-A78 and avoids the Cortex-A53 erratum, like the C++ side", () => {
    const android = withAbi(resolve({ os: "linux", arch: "aarch64", abi: "gnu", linuxSysroot: "/fake" }), "android");
    expect(cargoBuildInvocation(android).triple).toBe("aarch64-linux-android");
    expect(cpuFlags(android)).toEqual([
      "-Ctarget-cpu=generic",
      "-Ctarget-feature=+crc",
      "-Ztune-cpu=cortex-a78",
      "-Zllvm-target-feature=+fix-cortex-a53-835769",
    ]);
  });

  test("darwin arm64 and x64 name the C++ side's CPU model directly", () => {
    // `-mcpu=apple-m1` and `-march=nehalem` (x86 -march values are CPU names)
    // are LLVM CPU names, which `-Ctarget-cpu` takes as-is.
    expect(cpuFlags(resolve({ os: "darwin", arch: "aarch64" }))).toEqual(["-Ctarget-cpu=apple-m1"]);
    expect(cpuFlags(resolve({ os: "darwin", arch: "x64" }))).toEqual(["-Ctarget-cpu=nehalem"]);
    const linuxX64 = resolve({ os: "linux", arch: "x64", abi: "gnu", linuxSysroot: "/fake" });
    expect(cpuFlags(linuxX64)).toEqual(["-Ctarget-cpu=nehalem"]);
    expect(cpuFlags(withAbi(linuxX64, "android"))).toEqual(["-Ctarget-cpu=nehalem"]);
  });
});

describe("ASAN stack-use-after-return instrumentation", () => {
  // JSC's conservative GC scan needs every frame on the machine stack, so an
  // ASAN build runs with `detect_stack_use_after_return=0` and the fake-stack
  // prologue that the default `runtime` mode emits is dead code. clang has a
  // driver flag that leaves it out. rustc has none and takes the LLVM option
  // behind that flag.
  const clangFlag = "-fsanitize-address-use-after-return=never";
  const rustFlag = "-Cllvm-args=-asan-use-after-return=never";
  const linuxX64: PartialConfig = { os: "linux", arch: "x64", abi: "gnu", linuxSysroot: "/fake" };

  /** Every C and C++ flag list a config produces: bun's own sources, then the deps. */
  function compileFlagLists(cfg: Config): string[][] {
    const bun = computeFlags(cfg);
    const deps = computeDepFlags(cfg);
    return [bun.cflags, bun.cxxflags, deps.cflags, deps.cxxflags];
  }

  function rustflags(cfg: Config): string[] {
    return cargoBuildInvocation(cfg).env.CARGO_ENCODED_RUSTFLAGS!.split("\x1f");
  }

  test("an ASAN build compiles it out of the C/C++ half and the Rust half", () => {
    for (const buildType of ["Debug", "Release"] as const) {
      const cfg = resolve({ ...linuxX64, buildType, asan: true });
      for (const flags of compileFlagLists(cfg)) {
        expect(flags).toContain("-fsanitize=address");
        expect(flags).toContain(clangFlag);
      }
      expect(rustflags(cfg)).toContain("-Zsanitizer=address");
      expect(rustflags(cfg)).toContain(rustFlag);
    }
  });

  // clang reports its flag as an unused argument when -fsanitize=address is
  // absent, which -Werror turns into a failed compile.
  test("a build without ASAN passes neither flag", () => {
    for (const buildType of ["Debug", "Release"] as const) {
      const cfg = resolve({ ...linuxX64, buildType, asan: false });
      for (const flags of compileFlagLists(cfg)) {
        expect(flags).not.toContain("-fsanitize=address");
        expect(flags).not.toContain(clangFlag);
      }
      expect(rustflags(cfg)).not.toContain("-Zsanitizer=address");
      expect(rustflags(cfg)).not.toContain(rustFlag);
    }
  });
});

describe("what shortens a CI build", () => {
  const linux = (partial: PartialConfig = {}) =>
    resolve({ os: "linux", arch: "x64", abi: "gnu", linuxSysroot: "/fake", ci: true, ...partial });

  test("rustc's frontend is parallel in every build but a versioned release", () => {
    expect(cargoBuildInvocation(linux()).rustflags).toContain("-Zthreads=8");
    expect(cargoBuildInvocation(linux({ ci: false, canary: false })).rustflags).toContain("-Zthreads=8");
    expect(cargoBuildInvocation(linux({ canary: false })).rustflags).not.toContain("-Zthreads=8");
  });

  test("bun_sema is split unless the build has its own number of codegen units", () => {
    const split = "profile.release.package.bun_sema.codegen-units=4";
    expect(cargoBuildInvocation(linux()).args).toContain(split);
    expect(cargoBuildInvocation(linux({ canary: false })).args).toContain(split);
    expect(cargoBuildInvocation(linux({ asan: true })).args).not.toContain(split);
    expect(cargoBuildInvocation(linux({ rustCodegenUnits: 16 })).args).not.toContain(split);
  });

  test("only CI's jsc and testaot skip the link's optimisation", () => {
    const windows = (arch: Arch) => resolve({ os: "windows", arch, winsysroot: "/fake", ci: true });
    expect(computeTestProgramLtoFlags(linux())).toEqual(["-Wl,--lto-O0", "-Wl,--lto-CGO2"]);
    expect(computeTestProgramLtoFlags({ ...windows("x64"), lto: true })).toEqual(["/opt:lldlto=0", "/opt:lldltocgo=2"]);
    expect(computeTestProgramLtoFlags({ ...windows("aarch64"), lto: true })).toEqual([]);
    const darwin = { ...resolve({ os: "darwin", arch: "aarch64" }), ci: true, lto: true };
    const darwinCross = { ...darwin, crossTarget: "arm64-apple-macosx" };
    expect(computeTestProgramLtoFlags(darwinCross)).toEqual(["-Wl,--lto-O0", "-Wl,--lto-CGO2"]);
    expect(computeTestProgramLtoFlags({ ...darwin, crossTarget: undefined })).toEqual([]);
    expect(computeTestProgramLtoFlags(linux({ asan: true }))).toEqual([]);
    expect(computeTestProgramLtoFlags(linux({ ci: false }))).toEqual([]);
    expect(computeFlags(linux()).ldflags.filter(flag => flag.includes("--lto-O"))).toEqual(["-Wl,--lto-O2"]);
  });
});

describe("clang's LLVM and rustc's LLVM", () => {
  function resolveWith(clangVersion: string | undefined, rustLlvmVersion: string | undefined, lto: boolean): Config {
    return resolveConfig(
      { os: "linux", arch: "x64", abi: "gnu", linuxSysroot: "/fake", buildType: "Release", lto },
      { ...mockToolchain, clangVersion, rustLlvmVersion },
    );
  }

  test("different major versions fail configure with both versions named, whichever is newer, with and without LTO", () => {
    for (const lto of [true, false]) {
      expect(() => resolveWith("23.1.1", "24.0.2", lto)).toThrow(
        "clang is LLVM 23.1.1 and rustc's LLVM is 24.0.2; they have to be the same major version",
      );
      expect(() => resolveWith("23.1.1", "22.1.4", lto)).toThrow(
        "clang is LLVM 23.1.1 and rustc's LLVM is 22.1.4; they have to be the same major version",
      );
    }
  });

  test("the same major version configures", () => {
    expect(resolveWith("23.1.1", "23.1.1", true).lto).toBe(true);
    expect(resolveWith("23.1.1", "23.0.0", true).lto).toBe(true);
    expect(resolveWith("23.1.1", "23.1.1", false).lto).toBe(false);
  });

  test("a version that is not known is not compared", () => {
    expect(resolveWith("23.1.1", undefined, true).lto).toBe(true);
    expect(resolveWith(undefined, "24.0.2", true).lto).toBe(true);
  });
});
