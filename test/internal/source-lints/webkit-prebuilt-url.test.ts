/** Build-config regression tests for WebKit prebuilt URL computation: default
 * WEBKIT_VERSION is used as the release tag; --webkit-version overrides still
 * hit the plain `autobuild-<sha>` tag. Configure-time only. */
import { describe, expect, test } from "bun:test";
import { isMacOS, isWindows, tempDir } from "harness";
import { chmodSync } from "node:fs";
import { join } from "node:path";

import {
  resolveConfig,
  webkitVersionName,
  type Config,
  type PartialConfig,
  type Toolchain,
} from "../../../scripts/build/config.ts";
import { allDeps } from "../../../scripts/build/deps/index.ts";
import { previewCommit, webkit, WEBKIT_VERSION, webkitSha256Sums } from "../../../scripts/build/deps/webkit.ts";
import { pinnedSha256 } from "../../../scripts/build/download.ts";

/** A fully-populated fake toolchain — resolveConfig never spawns any of these. */
function mockToolchain(): Toolchain {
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
  };
}

/** Shorthand: a Linux glibc x64 release target. linuxSysroot stubbed so the
 * cross-arch block in resolveConfig never throws on a non-x64-glibc host. */
function resolveLinuxRelease(partial: PartialConfig = {}): Config {
  return resolveConfig(
    {
      os: "linux",
      arch: "x64",
      abi: "gnu",
      buildType: "Release",
      lto: false,
      baseline: false,
      linuxSysroot: "/fake/linux-sysroot",
      ...partial,
    },
    mockToolchain(),
  );
}

function prebuiltUrlOf(cfg: Config): string {
  const src = webkit.source(cfg);
  if (src.kind !== "prebuilt") throw new Error(`expected prebuilt source, got ${src.kind}`);
  return src.url;
}

describe("process.versions.webkit", () => {
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const preview = "autobuild-preview-pr-999-01234567";

  test("is the sha of a commit, also if a preview is pinned", () => {
    expect(webkitVersionName(WEBKIT_VERSION)).toMatch(/^[0-9a-f]{40}$/);
    expect(webkitVersionName(commit)).toBe(commit);
    expect(webkitVersionName(`autobuild-${commit}`)).toBe(commit);
    expect(webkitVersionName(preview)).toBe("preview-pr-999-01234567");
  });

  test("a pinned preview needs its own commit, and nothing else has one", () => {
    expect(previewCommit(preview, commit)).toBe(commit);
    expect(previewCommit(commit, undefined)).toBeUndefined();
    expect(() => previewCommit(preview, undefined)).toThrow("doesn't belong to autobuild-preview-pr-999-01234567");
    expect(() => previewCommit(preview, "01234567")).toThrow("doesn't belong to");
    expect(() => previewCommit(preview, commit.replace("0", "f"))).toThrow("doesn't belong to");
    expect(() => previewCommit(commit, commit)).toThrow("doesn't belong to");
  });
});

describe("process.versions", () => {
  test("has the pin of every dependency that has one", () => {
    // Neither has a pin of its own to report: `node`, `v8` and `modules` are REPORTED_NODEJS_*, and `sqlite` is what
    // sqlite3_libversion() returns at run time. Every other dependency sets `versionMacro`, and constructVersions()
    // in BunProcess.cpp doesn't compile without a row for its constant.
    expect(allDeps.filter(dep => dep.versionMacro === undefined).map(dep => dep.name)).toEqual(["nodejs", "sqlite"]);
  });
});

describe("WebKit prebuilt URL", () => {
  // Mirrors prebuiltUrl(): 40-hex shas get the autobuild- prefix, tags pass
  // through, so these assertions hold for both WEBKIT_VERSION forms.
  const defaultTag = WEBKIT_VERSION.startsWith("autobuild-") ? WEBKIT_VERSION : `autobuild-${WEBKIT_VERSION}`;

  test("default webkitVersion is used as the release tag", () => {
    const cfg = resolveLinuxRelease();
    expect(cfg.webkitVersion).toBe(WEBKIT_VERSION);
    expect(prebuiltUrlOf(cfg)).toBe(
      `https://github.com/oven-sh/WebKit/releases/download/${defaultTag}/bun-webkit-linux-amd64.tar.gz`,
    );
  });

  test("lto picks the -lto artifact from the same release tag", () => {
    const cfg = resolveLinuxRelease({ lto: true });
    expect(prebuiltUrlOf(cfg)).toBe(
      `https://github.com/oven-sh/WebKit/releases/download/${defaultTag}/bun-webkit-linux-amd64-lto.tar.gz`,
    );
  });

  test("debug picks the -debug artifact from the same release tag", () => {
    const cfg = resolveConfig(
      { os: "linux", arch: "x64", abi: "gnu", buildType: "Debug", asan: false, baseline: false, linuxSysroot: "/fake" },
      mockToolchain(),
    );
    expect(prebuiltUrlOf(cfg)).toBe(
      `https://github.com/oven-sh/WebKit/releases/download/${defaultTag}/bun-webkit-linux-amd64-debug.tar.gz`,
    );
  });

  test("every variant has the suffix of its lane", () => {
    const suffixOf = (partial: PartialConfig) =>
      prebuiltUrlOf(resolveLinuxRelease(partial)).match(/bun-webkit-linux-amd64(.*)\.tar\.gz$/)?.[1];
    expect({
      release: suffixOf({}),
      lto: suffixOf({ lto: true }),
      ltoHardened: suffixOf({ lto: true, hardened: true }),
      hardened: suffixOf({ hardened: true }),
      asan: suffixOf({ asan: true }),
      assertions: suffixOf({ assertions: true }),
      fuzzilli: suffixOf({ assertions: true, fuzzilli: true }),
    }).toEqual({
      release: "",
      lto: "-lto",
      ltoHardened: "-lto-hardened",
      hardened: "-hardened",
      asan: "-asan",
      assertions: "-assertions",
      fuzzilli: "-assertions-coverage",
    });
  });

  test("baseline does not affect the suffix (every x64 WebKit is built at the nehalem floor)", () => {
    expect(prebuiltUrlOf(resolveLinuxRelease({ lto: true, baseline: true }))).toBe(
      `https://github.com/oven-sh/WebKit/releases/download/${defaultTag}/bun-webkit-linux-amd64-lto.tar.gz`,
    );
    expect(prebuiltUrlOf(resolveLinuxRelease({ asan: true, baseline: true }))).toBe(
      `https://github.com/oven-sh/WebKit/releases/download/${defaultTag}/bun-webkit-linux-amd64-asan.tar.gz`,
    );
  });

  test("--hardened=on takes the hardened prebuilt where one is published", () => {
    expect(prebuiltUrlOf(resolveLinuxRelease({ hardened: true }))).toBe(
      `https://github.com/oven-sh/WebKit/releases/download/${defaultTag}/bun-webkit-linux-amd64-hardened.tar.gz`,
    );
    expect(prebuiltUrlOf(resolveLinuxRelease({ hardened: true, lto: true }))).toBe(
      `https://github.com/oven-sh/WebKit/releases/download/${defaultTag}/bun-webkit-linux-amd64-lto-hardened.tar.gz`,
    );
    const others = [
      { arch: "aarch64" },
      { buildType: "Debug" },
      { asan: true },
      { assertions: true },
      { fuzzilli: true },
    ];
    for (const other of others as PartialConfig[]) {
      expect(() => resolveLinuxRelease({ hardened: true, ...other })).toThrow("or webkit=local");
      expect(resolveLinuxRelease({ hardened: true, webkit: "local", ...other }).hardened).toBe(true);
    }
    expect(() => resolveLinuxRelease({ hardened: true, abi: "musl" })).toThrow("or webkit=local");
  });

  test("--hardened-malloc=on takes a prebuilt compiled with it where one is published", () => {
    const hardened: PartialConfig = { hardened: true, lto: true, hardenedMalloc: true };
    const name = (partial: PartialConfig) =>
      prebuiltUrlOf(resolveLinuxRelease({ ...hardened, ...partial }))
        .split("/")
        .pop();
    expect(name({ webAssembly: false })).toBe(
      "bun-webkit-linux-amd64-lto-hardened-no-webassembly-hardened-malloc.tar.gz",
    );
    expect(name({})).toBe("bun-webkit-linux-amd64-lto-hardened-hardened-malloc.tar.gz");
    expect(name({ arch: "aarch64", baseline: false })).toBe(
      "bun-webkit-linux-arm64-lto-hardened-hardened-malloc.tar.gz",
    );
    for (const other of [{ lto: false }, { hardened: false }] as PartialConfig[]) {
      expect(() => resolveLinuxRelease({ ...hardened, ...other })).toThrow("or webkit=local");
      expect(resolveLinuxRelease({ ...hardened, webkit: "local", ...other }).hardenedMalloc).toBe(true);
    }
  });

  test("--webkit-version=<sha> uses the plain autobuild-<sha> tag", () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const cfg = resolveLinuxRelease({ webkitVersion: sha });
    expect(prebuiltUrlOf(cfg)).toBe(
      `https://github.com/oven-sh/WebKit/releases/download/autobuild-${sha}/bun-webkit-linux-amd64.tar.gz`,
    );
  });

  test("--webkit-version=autobuild-* is passed through verbatim", () => {
    const tag = "autobuild-preview-pr-999-deadbeef";
    const cfg = resolveLinuxRelease({ webkitVersion: tag });
    expect(prebuiltUrlOf(cfg)).toBe(
      `https://github.com/oven-sh/WebKit/releases/download/${tag}/bun-webkit-linux-amd64.tar.gz`,
    );
  });

  test("webkit.sha256 has the pins of WEBKIT_VERSION (bun run pin-webkit)", async () => {
    const lines = (await Bun.file(webkitSha256Sums).text()).trimEnd().split("\n");
    const isPin = (line: string) => /^[0-9a-f]{64}  (\S+)\/bun-webkit-[\w-]+\.tar\.gz$/.exec(line)?.[1] === defaultTag;
    expect(lines.filter(line => !isPin(line))).toEqual([]);

    for (const partial of [{}, { lto: true }, { lto: true, hardened: true }, { asan: true }, { hardened: true }]) {
      const url = prebuiltUrlOf(resolveLinuxRelease(partial));
      expect([url, pinnedSha256(webkitSha256Sums, url)]).toEqual([url, expect.stringMatching(/^[0-9a-f]{64}$/)]);
    }
  });

  /** The tarball a release build links when nothing is said about LTO, and whether it is pinned. */
  const releasePrebuilt = (partial: PartialConfig, toolchain = mockToolchain()) => {
    const url = prebuiltUrlOf(resolveConfig({ buildType: "Release", ...partial }, toolchain));
    return [url.split("/").pop(), pinnedSha256(webkitSha256Sums, url) !== undefined];
  };

  test("a release build for FreeBSD or Windows is LTO on both architectures, and its prebuilt is pinned", () => {
    expect([
      releasePrebuilt({ os: "freebsd", arch: "x64", freebsdSysroot: "/fake" }),
      releasePrebuilt({ os: "freebsd", arch: "aarch64", freebsdSysroot: "/fake" }),
      releasePrebuilt({ os: "windows", arch: "x64", winsysroot: "/fake" }),
      releasePrebuilt({ os: "windows", arch: "aarch64", winsysroot: "/fake" }),
    ]).toEqual([
      ["bun-webkit-freebsd-amd64-lto.tar.gz", true],
      ["bun-webkit-freebsd-arm64-lto.tar.gz", true],
      ["bun-webkit-windows-amd64-lto.tar.gz", true],
      ["bun-webkit-windows-arm64-lto.tar.gz", true],
    ]);
  });

  test.skipIf(isWindows)("a release build for Android is LTO on both architectures, and its prebuilt is pinned", () => {
    // For Android resolveConfig reads the NDK, and asks clang for its resource directory.
    const prebuilt = `ndk/toolchains/llvm/prebuilt/${isMacOS ? "darwin" : "linux"}-x86_64`;
    using dir = tempDir("webkit-prebuilt-android", {
      [`${prebuilt}/sysroot/.keep`]: "",
      [`${prebuilt}/lib/clang/18/.keep`]: "",
      "clang": `#!/bin/sh\necho "$(dirname "$0")/resources"\n`,
    });
    const cc = join(String(dir), "clang");
    chmodSync(cc, 0o755);
    const android = (arch: "x64" | "aarch64") =>
      releasePrebuilt(
        { os: "linux", abi: "android", arch, androidNdk: join(String(dir), "ndk") },
        { ...mockToolchain(), cc },
      );
    expect([android("x64"), android("aarch64")]).toEqual([
      ["bun-webkit-linux-amd64-android-lto.tar.gz", true],
      ["bun-webkit-linux-arm64-android-lto.tar.gz", true],
    ]);
  });

  test("the pins apply to WEBKIT_VERSION however it is spelled, and to no other version", () => {
    const sumsOf = (partial: PartialConfig) => {
      const src = webkit.source(resolveLinuxRelease(partial));
      return src.kind === "prebuilt" ? src.sha256sums : src.kind;
    };
    expect(sumsOf({})).toBe(webkitSha256Sums);
    expect(sumsOf({ webkitVersion: defaultTag })).toBe(webkitSha256Sums);
    expect(sumsOf({ webkitVersion: "autobuild-preview-pr-999-deadbeef" })).toBeUndefined();
  });

  test("WEBKIT_VERSION is either a 40-hex sha or an autobuild-* tag", () => {
    expect(/^[0-9a-f]{40}$/.test(WEBKIT_VERSION) || WEBKIT_VERSION.startsWith("autobuild-")).toBe(true);
  });
});
