import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { binaryExpectations, strippedExpectations } from "../../scripts/build/binary-expectations.ts";
import { resolveConfig, type Config, type PartialConfig, type Toolchain } from "../../scripts/build/config.ts";
import { boringssl } from "../../scripts/build/deps/boringssl.ts";
import { webkit } from "../../scripts/build/deps/webkit.ts";
import { fetchCliPath } from "../../scripts/build/fetch-cli.ts";
import {
  computeDepFlags,
  computeFlags,
  computeHardeningFlags,
  extraFlagsFor,
  fileOverrides,
  hardeningFlags,
} from "../../scripts/build/flags.ts";
import { cargoBuildInvocation } from "../../scripts/build/rust.ts";
import type { DirectBuild } from "../../scripts/build/source.ts";
import { unmarkedBranchTargets } from "../../scripts/build/verify-binary.ts";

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

function linuxConfig(partial: PartialConfig, buildDir: string, toolchain = mockToolchain()): Config {
  return resolveConfig(
    {
      os: "linux",
      arch: "x64",
      abi: "gnu",
      buildType: "Release",
      webkit: "local",
      buildDir,
      linuxSysroot: buildDir,
      ...partial,
    },
    toolchain,
  );
}

function everyFlagOf(cfg: Config) {
  const own = computeFlags(cfg);
  const dependencies = computeDepFlags(cfg);
  return {
    c: own.cflags,
    cxx: own.cxxflags,
    dependencyC: dependencies.cflags,
    dependencyCxx: dependencies.cxxflags,
    link: own.ldflags,
    rust: cargoBuildInvocation(cfg).env.CARGO_ENCODED_RUSTFLAGS.split("\x1f"),
  };
}

const compilerFlags = [
  "-fstack-protector-strong",
  "-D_FORTIFY_SOURCE=2",
  "-fstack-clash-protection",
  "-ftrivial-auto-var-init=zero",
  "-ftrivial-auto-var-init-max-size=4096",
  "-fno-delete-null-pointer-checks",
  "-fno-strict-overflow",
  "-fno-strict-aliasing",
  "-fsanitize=array-bounds",
  "-fsanitize-trap=array-bounds",
  "-D_GLIBCXX_ASSERTIONS=1",
  "-fPIE",
  "-DBUN_HARDENED=1",
  "-DENABLE_AOT_POSITION_INDEPENDENT_IMAGE=1",
];
// Written out a second time on purpose: a name that prints, writes a file or changes what is checked does not get in by one edit.
const namesOfSizesAndPace = [
  "mimalloc_allow_thp",
  "mimalloc_arena_eager_commit",
  "mimalloc_arena_purge_mult",
  "mimalloc_arena_reserve",
  "mimalloc_minimal_purge_size",
  "mimalloc_purge_decommits",
  "mimalloc_purge_delay",
  "mimalloc_purge_holes",
  "mimalloc_purge_holes_large_floor",
  "mimalloc_purge_holes_large_floor_epochs",
  "mimalloc_purge_holes_min_interval",
  "mimalloc_scavenger",
];

const rustFlags = [
  "-Crelocation-model=pie",
  "--cfg=bun_hardened",
  "-Zstack-protector=strong",
  "-Coverflow-checks=on",
  "-Zub-checks=yes",
];
const linkFlags = ["-pie", "-Wl,-z,now", "-Wl,-z,relro", "-Wl,-z,separate-code", "-Wl,-z,noexecstack"];
const flagsOfBoringSSL = (cfg: Config) => (boringssl.build(cfg) as DirectBuild).cflags;
const recordBufferMalloc = "-DBORINGSSL_RECORD_BUFFER_MALLOC=Bun__allocateBytes";

test("--hardened=on gives every C and C++ source, every crate and the link its mitigations", () => {
  using dir = tempDir("build-hardened-flags", {});
  const cfg = linuxConfig({ hardened: true }, String(dir));
  const flags = everyFlagOf(cfg);
  expect(hardeningFlags).toEqual(compilerFlags);
  expect(computeHardeningFlags(cfg)).toEqual(compilerFlags);
  for (const list of [flags.c, flags.cxx, flags.dependencyC, flags.dependencyCxx]) {
    expect(list).toEqual(expect.arrayContaining(compilerFlags));
    for (const flag of ["-fno-stack-protector", "-fno-pic", "-fno-pie"]) expect(list).not.toContain(flag);
  }
  expect(flags.rust).toEqual(expect.arrayContaining(rustFlags));
  expect(flags.link).toEqual(expect.arrayContaining(linkFlags));
});

test("the allocator reads only sizes and pace from a locked environment", async () => {
  const source = await Bun.file(new URL("../../src/malloc/options.rs", import.meta.url)).text();
  const [, table] = /const ALLOWED_IN_LOCKED_ENVIRONMENT: [^=]*= &\[([^\]]*)\]/.exec(source)!;
  expect(table.match(/\w+/g)).toEqual(namesOfSizesAndPace as RegExpMatchArray);
});

test("a build without --hardened has none of them", () => {
  using dir = tempDir("build-hardened-flags-off", {});
  const cfg = linuxConfig({}, String(dir));
  const flags = everyFlagOf(cfg);
  expect(computeHardeningFlags(cfg)).toEqual([]);
  const all = Object.values(flags).flat();
  for (const flag of [...compilerFlags, ...rustFlags, ...linkFlags]) expect(all).not.toContain(flag);
  expect(flags.c).toContain("-fno-stack-protector");
});

test("the file that --hardened-malloc=on makes is checked for a message that only each part of its allocator has", () => {
  using dir = tempDir("build-hardened-flags-strings", {});
  const cfg = linuxConfig({ hardenedMalloc: true }, String(dir));
  const [ofAllocator, ofWebKit, ofRust, ...more] = binaryExpectations(cfg).requiredStrings!;
  expect({ ofWebKit, more }).toEqual({ ofWebKit: "error: no memory for the heaps of WebKit's allocator", more: [] });
  const sourceOf = (file: string) => readFileSync(join(import.meta.dir, "../../src", file), "utf8");
  expect(sourceOf("malloc/domain.rs")).toContain(`"${ofAllocator} {domain} is full"`);
  expect(sourceOf("global_allocator/sorted.rs")).toContain(`exit_with(b"${ofRust}`);
  expect(strippedExpectations(cfg)!.requiredStrings).toEqual([ofAllocator, ofWebKit, ofRust]);
  // The address sanitizer has its own allocator.
  expect(binaryExpectations(linuxConfig({ hardenedMalloc: true, asan: true }, String(dir))).requiredStrings).toEqual(
    [],
  );
  expect(binaryExpectations(linuxConfig({}, String(dir))).requiredStrings).toEqual([]);
});

test("only --hardened-malloc=on keeps kinds of memory apart, in every part at once", () => {
  using dir = tempDir("build-hardened-flags-domains", {});
  for (const hardened of [true, false]) {
    const on = linuxConfig({ hardened, hardenedMalloc: true }, String(dir));
    const flags = everyFlagOf(on);
    expect(flags.cxx).toContain("-DBUN_HARDENED_MALLOC=1");
    expect(flags.c).toContain("-DBUN_HARDENED_MALLOC=1");
    expect(flags.rust).toContain("--cfg=bun_hardened_malloc");
    expect(flagsOfBoringSSL(on)).toContain(recordBufferMalloc);

    const off = linuxConfig({ hardened }, String(dir));
    const all = Object.values(everyFlagOf(off)).flat();
    for (const flag of ["-DBUN_HARDENED_MALLOC=1", "--cfg=bun_hardened_malloc"]) expect(all).not.toContain(flag);
    expect(flagsOfBoringSSL(off)).not.toContain(recordBufferMalloc);
  }
  expect(() => linuxConfig({ abi: "musl", hardenedMalloc: true }, String(dir))).toThrow(
    "hardenedMalloc=true requires os=linux and abi=gnu",
  );
});

test("on arm64 --hardened-malloc=on signs return addresses and marks branch targets, in every part at once", () => {
  using dir = tempDir("build-hardened-flags-branches", {});
  const ofCompiler = [
    "-mbranch-protection=pac-ret+bti",
    "-DENABLE_RETURN_ADDRESS_SIGNING=1",
    "-DENABLE_BRANCH_TARGET_IDENTIFICATION=1",
  ];
  const ofRust = ["-Zbranch-protection=pac-ret,bti", "--cfg=bun_marks_branch_targets"];
  const ofLink = [`-Wl,-T,${join(import.meta.dir, "../../src/unmarked-code.ld")}`, "-Wl,-z,force-bti"];
  const on = linuxConfig({ arch: "aarch64", hardened: true, hardenedMalloc: true }, String(dir));
  const flags = everyFlagOf(on);
  for (const list of [flags.c, flags.cxx, flags.dependencyC, flags.dependencyCxx])
    expect(list).toEqual(expect.arrayContaining(ofCompiler));
  expect(flags.rust).toEqual(expect.arrayContaining(ofRust));
  expect(flags.link).toEqual(expect.arrayContaining(ofLink));
  expect(binaryExpectations(on).addressesThatNothingBranchesTo).toBeArray();

  for (const partial of [{ arch: "aarch64" }, { hardened: true, hardenedMalloc: true }] as PartialConfig[]) {
    const off = linuxConfig(partial, String(dir));
    const all = Object.values(everyFlagOf(off)).flat();
    for (const flag of [...ofCompiler, ...ofRust, ...ofLink]) expect(all).not.toContain(flag);
    expect(binaryExpectations(off).addressesThatNothingBranchesTo).toBeUndefined();
  }
});

test("the check of the link finds each address of code that is taken and holds no mark", () => {
  const [btiC, btiJ, paciasp, nop] = [0xd503245f, 0xd503249f, 0xd503233f, 0xd503201f];
  const adr = (distance: number) => (0x10000000 | ((distance & 3) << 29) | (((distance >> 2) & 0x7ffff) << 5)) >>> 0;
  const adrpOfThisPage = (register: number) => (0x90000000 | register) >>> 0;
  const add = (register: number, offset: number) => (0x91000000 | (offset << 10) | (register << 5) | register) >>> 0;
  const words = (...values: number[]) => Buffer.from(new Uint32Array(values).buffer);
  const triples = (...values: number[][]) => Buffer.from(new BigUint64Array(values.flat().map(BigInt)).buffer);
  const text = 0x10000;
  const sections: [name: string, type: number, flags: number, address: number, bytes: Buffer][] = [
    [".dynsym", 11, 2, 0x100, triples([0, text, 0], [0, text + 12, 0])],
    [
      ".rela.dyn",
      4,
      2,
      0x200,
      triples([0, 1027, text + 8], [0, 1027, text + 16], [0, 1027, 0x20000], [0, 257, text + 20]),
    ],
    [
      ".text",
      1,
      6,
      text,
      words(
        btiC,
        btiJ,
        paciasp,
        nop,
        nop,
        nop,
        nop,
        nop,
        adr(-28),
        adr(-12),
        adr(0),
        adr(-13),
        adrpOfThisPage(3),
        nop,
        add(4, 20),
        add(3, 28),
      ),
    ],
    [".text.unmarked", 1, 6, 0x20000, words(nop)],
    [".plt", 1, 6, 0x20010, words(nop)],
    [".text.unlikely", 1, 6, 0x20020, words(nop)],
  ];
  expect(
    unmarkedBranchTargets(
      sections.map(([name, type, flags, address, bytes]) => ({ name, type, flags, address, size: bytes.length })),
      index => sections[index][4],
    ),
  ).toEqual({
    taken: 7,
    unmarked: [text + 12, text + 16, text + 24, text + 28],
    unguardedSections: [".text.unlikely"],
  });
});

test("only --require-mdwe=off lets a hardened build's executables start on a kernel without PR_SET_MDWE", () => {
  using dir = tempDir("build-hardened-flags-mdwe", {});
  const startsWithout = "--cfg=bun_starts_without_mdwe";
  expect(everyFlagOf(linuxConfig({ hardened: true }, String(dir))).rust).not.toContain(startsWithout);
  expect(everyFlagOf(linuxConfig({ hardened: true, requireMdwe: false }, String(dir))).rust).toContain(startsWithout);
  expect(everyFlagOf(linuxConfig({}, String(dir))).rust).not.toContain(startsWithout);
  expect(() => linuxConfig({ requireMdwe: true }, String(dir))).toThrow("requireMdwe=true requires hardened=true");
});

test("only --lock-environment=off lets tests steer a hardened build by the environment", () => {
  using dir = tempDir("build-hardened-flags-environment", {});
  const locked = linuxConfig({ hardened: true }, String(dir));
  expect(everyFlagOf(locked).rust).toContain("--cfg=bun_locked_environment");
  expect(everyFlagOf(locked).cxx).toContain("-DBUN_LOCKED_ENVIRONMENT=1");
  for (const cfg of [
    linuxConfig({ hardened: true, lockEnvironment: false }, String(dir)),
    linuxConfig({}, String(dir)),
  ]) {
    expect(everyFlagOf(cfg).rust).not.toContain("--cfg=bun_locked_environment");
    expect(everyFlagOf(cfg).cxx).not.toContain("-DBUN_LOCKED_ENVIRONMENT=1");
  }
  expect(() => linuxConfig({ lockEnvironment: true }, String(dir))).toThrow(
    "lockEnvironment=true requires hardened=true",
  );
});

test("--guarded-pages is on with --hardened=on, and either can be had without the other where WebKit is compiled too", () => {
  using dir = tempDir("build-hardened-flags-guarded-pages", {});
  const define = "-DENABLE_AOT_GUARDED_PAGES=1";
  for (const partial of [{ hardened: true }, { guardedPages: true }] as PartialConfig[]) {
    const flags = everyFlagOf(linuxConfig(partial, String(dir)));
    for (const list of [flags.c, flags.cxx, flags.dependencyC, flags.dependencyCxx]) expect(list).toContain(define);
  }
  for (const partial of [{}, { hardened: true, guardedPages: false }] as PartialConfig[])
    expect(Object.values(everyFlagOf(linuxConfig(partial, String(dir)))).flat()).not.toContain(define);
  expect(everyFlagOf(linuxConfig({ hardened: true, webkit: "prebuilt" }, String(dir))).cxx).toContain(define);
  for (const partial of [{ guardedPages: true }, { hardened: true, guardedPages: false }] as PartialConfig[])
    expect(() => linuxConfig({ ...partial, webkit: "prebuilt" }, String(dir))).toThrow("requires webkit=local");
});

test("--execute-only-start is off with --hardened=on, and either can be had without the other where WebKit is compiled too", () => {
  using dir = tempDir("build-hardened-flags-execute-only", {});
  const [define, word] = ["-DBUN_REFUSES_EXECUTE_ONLY_START=1", "--cfg=bun_refuses_execute_only_start"];
  for (const partial of [{ hardened: true }, { executeOnlyStart: false }] as PartialConfig[]) {
    const flags = everyFlagOf(linuxConfig(partial, String(dir)));
    for (const list of [flags.c, flags.cxx, flags.dependencyC, flags.dependencyCxx]) expect(list).toContain(define);
    expect(flags.rust).toContain(word);
  }
  for (const partial of [{}, { hardened: true, executeOnlyStart: true }] as PartialConfig[]) {
    const all = Object.values(everyFlagOf(linuxConfig(partial, String(dir)))).flat();
    expect(all).not.toContain(define);
    expect(all).not.toContain(word);
  }
  const withPrebuilt = everyFlagOf(linuxConfig({ hardened: true, webkit: "prebuilt" }, String(dir)));
  expect(withPrebuilt.cxx).toContain(define);
  expect(withPrebuilt.rust).toContain(word);
  expect(() => linuxConfig({ executeOnlyStart: false, webkit: "prebuilt" }, String(dir))).toThrow(
    "executeOnlyStart=false with hardened=false requires webkit=local",
  );
  expect(() => linuxConfig({ hardened: true, executeOnlyStart: true, webkit: "prebuilt" }, String(dir))).toThrow(
    "executeOnlyStart=true with hardened=true requires webkit=local",
  );
  expect(() => linuxConfig({ executeOnlyStart: false, abi: "android", arch: "aarch64" }, String(dir))).toThrow(
    "executeOnlyStart=false requires os=linux and abi=gnu or musl",
  );
});

test("a hardened build fails by a sentence where the prebuilt WebKit was compiled with an older list of flags", async () => {
  using dir = tempDir("build-hardened-flags-older-prebuilt", {
    "newer.a": "!<arch>\nJSC__AOT__mapsGuardedPages\0JSC__AOT__startsOnlyWhereItsFileCanBeRead\0",
    "older.a": "!<arch>\nJSC__AOT__mapsGuardedPages\0",
  });
  const asked = (partial: PartialConfig) =>
    webkit.provides(linuxConfig({ webkit: "prebuilt", ...partial }, String(dir))).requireDefined;
  const symbols = ["JSC__AOT__mapsGuardedPages", "JSC__AOT__startsOnlyWhereItsFileCanBeRead"];
  expect(asked({ hardened: true })).toEqual({ lib: "lib/libJavaScriptCore.a", symbols });
  expect(asked({})).toBeUndefined();

  async function check(lib: string) {
    const stamp = join(String(dir), lib + ".stamp");
    await using proc = Bun.spawn({
      cmd: [bunExe(), fetchCliPath, "check-defined", "WebKit", join(String(dir), lib), stamp, symbols.join(",")],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { output: stdout + stderr, stamped: existsSync(stamp), exitCode };
  }
  expect(await check("newer.a")).toEqual({ output: "", stamped: true, exitCode: 0 });
  const older = await check("older.a");
  expect(older.output).toContain(
    "older.a was not compiled with what this build asks of it. It does not define JSC__AOT__startsOnlyWhereItsFileCanBeRead",
  );
  expect({ stamped: older.stamped, exitCode: older.exitCode }).toEqual({ stamped: false, exitCode: 1 });
});

test("_FORTIFY_SOURCE is left out where nothing is optimized or ASan checks the same calls", () => {
  using dir = tempDir("build-hardened-flags-fortify", {});
  const others = compilerFlags.filter(flag => flag !== "-D_FORTIFY_SOURCE=2");
  for (const partial of [{ buildType: "Debug" }, { asan: true }] as PartialConfig[]) {
    const cfg = linuxConfig({ hardened: true, ...partial }, String(dir));
    expect(computeHardeningFlags(cfg)).toEqual(others);
    expect(everyFlagOf(cfg).c).not.toContain("-D_FORTIFY_SOURCE=2");
  }
});

// -mtune keeps the fortified wrappers out of line. WebKit's .github/scripts/lanes.mjs leaves it out too.
test("a build for arm64 names no processor to tune for, hardened or not", () => {
  using dir = tempDir("build-hardened-flags-tune", {});
  const tunes = (cfg: Config) =>
    Object.values(everyFlagOf(cfg)).flatMap(list => list.filter(flag => /^-(mtune|Ztune-cpu)=/.test(flag)));
  const hardened = linuxConfig({ hardened: true, arch: "aarch64" }, String(dir));
  expect(tunes(hardened)).toEqual([]);
  for (const list of [everyFlagOf(hardened).c, everyFlagOf(hardened).dependencyCxx]) {
    expect(list).toContain("-D_FORTIFY_SOURCE=2");
    expect(list).toContain("-march=armv8-a+crc");
  }
  expect(tunes(linuxConfig({ arch: "aarch64" }, String(dir)))).toEqual([]);
});

test("--hardened=on is refused where nothing can be hardened", () => {
  using dir = tempDir("build-hardened-flags-refused", {});
  for (const partial of [
    { os: "darwin", arch: "aarch64", abi: undefined },
    { abi: "android", arch: "aarch64" },
  ] as PartialConfig[])
    expect(() => linuxConfig({ hardened: true, ...partial }, String(dir))).toThrow("hardened=true requires os=linux");
});

test("--hardened=on strips with llvm-strip, which keeps PT_GNU_RELRO, or not at all", () => {
  using dir = tempDir("build-hardened-flags-strip", {});
  for (const arch of ["x64", "aarch64"] as const)
    expect(linuxConfig({ hardened: true, arch }, String(dir)).strip).toBe("/fake/llvm/bin/llvm-strip");
  expect(() => linuxConfig({ hardened: true }, String(dir), mockToolchain({ llvmStrip: undefined }))).toThrow(
    "hardened=true requires llvm-strip",
  );
  expect(linuxConfig({}, String(dir), mockToolchain({ llvmStrip: undefined })).strip).toEndWith("strip");
});

test("the kernels of Brotli, DEFLATE and zstd, which never call back into JavaScript, keep their arrays on a second stack", () => {
  using dir = tempDir("build-hardened-flags-safe-stack", {});
  const on = linuxConfig({ hardened: true }, String(dir));
  const off = linuxConfig({}, String(dir));
  const withAddressSanitizer = linuxConfig({ hardened: true, asan: true }, String(dir));
  const filesWithIt = (cfg: Config) => [
    ...new Set(
      fileOverrides.map(it => it.file).filter(file => extraFlagsFor(cfg, file).includes("-fsanitize=safe-stack")),
    ),
  ];
  expect(filesWithIt(on)).toEqual([
    "src/jsc/bindings/highway_brotli_quick.cpp",
    "src/jsc/bindings/highway_inflate.cpp",
    "src/jsc/bindings/highway_deflate.cpp",
    "src/jsc/bindings/highway_zstd_stages.cpp",
    "src/jsc/bindings/highway_zstd.cpp",
    "src/jsc/bindings/highway_zstd_ladder.cpp",
  ]);
  expect(filesWithIt({ ...on, debug: true })).toEqual(filesWithIt(on));
  expect(filesWithIt(off)).toEqual([]);
  expect(filesWithIt(withAddressSanitizer)).toEqual([]);
  expect(everyFlagOf(on).cxx).toContain("-DBUN_SAFE_STACK=1");
  expect(Object.values(everyFlagOf(on)).flat()).not.toContain("-fsanitize=safe-stack");
  expect(Object.values(everyFlagOf(off)).flat()).not.toContain("-DBUN_SAFE_STACK=1");
  expect(everyFlagOf(withAddressSanitizer).cxx).not.toContain("-DBUN_SAFE_STACK=1");
});
