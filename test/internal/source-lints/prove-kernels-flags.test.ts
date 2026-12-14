// scripts/prove-kernels compiles the compression kernels on its own. What it proves holds for what ships only if
// both are compiled with the flags that decide what the code means.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveConfig, type PartialConfig, type Toolchain } from "../../../scripts/build/config.ts";
import { highway } from "../../../scripts/build/deps/highway.ts";
import { computeFlags, extraFlagsFor } from "../../../scripts/build/flags.ts";
import { cargoBuildInvocation } from "../../../scripts/build/rust.ts";
import prover from "../../../scripts/prove-kernels/prover/flags.json";

const toolchain = {
  ...Object.fromEntries("cc cxx hostCc hostCxx ar ld ld64Lld strip llvmStrip dsymutil".split(" ").map(it => [it, it])),
  clangVersion: "23.1.1",
  clangResourceDir: "/fake",
  rustLlvmVersion: "23.1.1",
} as Toolchain;
const resolve = (partial: PartialConfig) =>
  resolveConfig({ linuxSysroot: "/fake", freebsdSysroot: "/fake", winsysroot: "/fake", ...partial }, toolchain);
const files = Object.entries(prover.files).map(
  ([name, flags]) => [`src/jsc/bindings/${name.replace(".optimized", "")}`, flags as string[]] as const,
);

// Flags that the prover can do without: they leave the meaning of the code alone, or only define what was undefined.
// A new one goes here, or into flags.json.
const harmless = new RegExp(
  `^-(${`W g -target= -sysroot= O2$ fdiagnostics- ferror-limit= ffile-prefix-map= fconstexpr-depth= fvisibility
  ffunction-sections fdata-sections faddrsig f(no-)?lto fno-split-lto-unit fforce-emit-vtables fno-pie
  f(no-)?whole-program-vtables fno-semantic-interposition fno-(asynchronous-)?unwind-tables fno-stack-protector
  fstack-clash-protection fno-c\\+\\+-static-destructors mno-omit-leaf-frame-pointer mbranches-within-32B-boundaries
  fwrapv A -check-cfg= -cfg=bun_codegen_embed -remap-path-prefix= Clink Cembed-bitcode= Cforce-unwind-tables=
  Cllvm-args=-addrsig Ctarget-cpu=generic Zshare-generics= Zthreads=`.replace(/\s+/g, "|")})`,
);

test.each([
  ["x64", "x64"],
  ["arm64", "aarch64"],
] as const)("the prover has the flags of the release for Linux %s", (name, arch) => {
  const cfg = resolve({ os: "linux", arch, abi: "gnu", buildType: "Release", ci: true });
  const { cxxflags, defines } = computeFlags(cfg);
  const compare = (what: string, build: string[], proved: string[]) =>
    expect({
      what,
      onlyProved: proved.filter(it => !build.includes(it)),
      onlyBuilt: build.filter(it => !proved.includes(it) && !harmless.test(it)),
    }).toEqual({ what, onlyProved: [], onlyBuilt: [] });

  for (const [file, flags] of files) {
    const words = new Set(readFileSync(join(cfg.cwd, file), "utf8").match(/\w+/g));
    const macros = defines.filter(it => /^(HWY_|_GLIBCXX|_FORTIFY)/.test(it) || words.has(it.split("=")[0]!));
    macros.push(...highway.provides(cfg).defines!);
    const build = [...cxxflags, ...macros.map(it => `-D${it}`), ...extraFlagsFor(cfg, file)];
    compare(file, build, [prover.clang[name], ...prover.clang.all, ...flags]);
  }
  compare("rustc", cargoBuildInvocation(cfg).rustflags, [prover.rustc[name], ...prover.rustc.all]);
});

test.each(["linux", "darwin", "windows", "freebsd"] as const)("what a proof relies on is defined on %s", os => {
  for (const arch of ["x64", "aarch64"] as const) {
    for (const buildType of ["Release", "Debug"] as const) {
      const cfg = resolve({ os, arch, buildType, ...(os === "linux" && { abi: "gnu" }) });
      for (const [file, flags] of files) expect(extraFlagsFor(cfg, file)).toEqual(expect.arrayContaining(flags));
    }
  }
});
