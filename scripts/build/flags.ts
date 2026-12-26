/**
 * Compiler, linker, and define flags for the bun target.
 *
 * Design: ONE flat table per flag category. Each entry has a `when` predicate
 * and a `desc`. To find out why a flag is set, grep for it in this file.
 * Related flags (e.g. `-fno-unwind-tables` + `--no-eh-frame-hdr` + strip
 * `-R .eh_frame`) live adjacent so their coupling is obvious.
 *
 * Note: dependency include paths (WebKit, boringssl, etc.) are NOT here —
 * they come from each dep's `Provides.includes`. This file covers only flags
 * that apply uniformly to bun's own C/C++ sources.
 */

import { join } from "node:path";
import { bunExeName, linksWithLld, type Config } from "./config.ts";
import { overridesDarwinAllocator, replacedOperatorNewSymbols } from "./darwin-allocator.ts";
import { quote, slash } from "./shell.ts";
import { loadFeatures } from "./trim/features.ts";
import { ucrtServicingLibDir } from "./winsysroot.ts";

function usesSafeStack(c: Pick<Config, "hardened" | "x64" | "abi" | "asan">): boolean {
  return c.hardened && c.x64 && c.abi === "gnu" && !c.asan;
}

/** What makes a translation unit report coverage to Fuzzilli: for Bun's own sources and, in an engine built from source, JavaScriptCore's. */
export function fuzzilliCoverageFlags(cfg: Pick<Config, "cwd" | "fuzzilli" | "fuzzilliCompilerOnly">): string[] {
  if (!cfg.fuzzilli) return [];
  const list = join(cfg.cwd, "scripts/build/fuzzilli-compiler-coverage.txt");
  return [
    "-fsanitize-coverage=trace-pc-guard",
    ...(cfg.fuzzilliCompilerOnly ? [`-fsanitize-coverage-allowlist=${list}`] : []),
  ];
}

export type FlagValue = string | string[] | ((cfg: Config) => string | string[]);

const keepTrimmedFunctions = (c: Config): string[] =>
  [...new Set(loadFeatures(c.cwd).features.flatMap(feature => feature.cFunctions ?? []))]
    .sort()
    .flatMap(name => ["-mllvm", `-force-attribute=${name}:noinline`]);

/**
 * Main-thread stack size for darwin executables (18 MB — JSC's interpreter
 * and the bundler's visitor recursion both go deep). Passed to the linker as
 * `-Wl,-stack_size` on native darwin links; ld64.lld parses but doesn't
 * implement that option, so cross links additionally patch LC_MAIN.stacksize
 * post-link with the same value (shims/macho-postlink.c). Keep in sync with
 * the Windows `/STACK:` reserve and the Linux `-z stack-size` below.
 */
export const DARWIN_STACK_SIZE = "0x1200000";

export interface Flag {
  /** Flag(s) to emit. Can be a function for flags that interpolate config values. */
  flag: FlagValue;
  /** Predicate. Omitted = always. */
  when?: (cfg: Config) => boolean;
  /** Restrict to one language. Omitted = both C and C++. */
  lang?: "c" | "cxx";
  /** What this flag does. */
  desc: string;
  /**
   * linkerFlags only: part of the toolchain half of the link line (triple +
   * sysroot, which linker, C++ runtime, PIE policy, deployment target,
   * sanitizer runtime), which any executable for the target needs, not only
   * bun. See computeTargetLinkFlags().
   */
  toolchain?: true;
}

// ═══════════════════════════════════════════════════════════════════════════
// CPU TARGET FLAGS
//   -march/-mcpu/-mtune. Split out for computeCpuTargetFlags().
// ═══════════════════════════════════════════════════════════════════════════

/**
 * The same as `MARCH_FLAG` in oven-sh/WebKit's .github/scripts/lanes.mjs. They change together: on arm64 LLVM inlines
 * no function into one with another tune CPU, so LTO would inline nothing between bun and the prebuilt.
 */
export const cpuTargetFlags: Flag[] = [
  {
    flag: "-mcpu=apple-m1",
    when: c => c.darwin && c.arm64,
    desc: "Target Apple M1 (works on all Apple Silicon)",
  },
  {
    flag: "-march=armv8-a+crc",
    when: c => (c.linux || c.freebsd) && c.arm64 && c.abi !== "android",
    desc: "ARM64 Linux/FreeBSD: ARMv8-A base + CRC. No -mtune: it keeps the fortified wrappers out of line",
  },
  {
    flag: ["-march=armv8-a+crc", "-mtune=cortex-a78"],
    when: c => c.linux && c.arm64 && c.abi === "android",
    desc: "ARM64 Android: ARMv8-A base + CRC, tuned for Cortex-A78 (common big core)",
  },
  {
    // No -mtune: Windows-on-ARM hardware is Snapdragon (Oryon / Cortex-X), and
    // generic tuning is what MSVC, Chromium and Rust ship there.
    flag: "/clang:-march=armv8-a+crc",
    when: c => c.windows && c.arm64,
    desc: "ARM64 Windows: ARMv8-A base + CRC, generic tuning (clang-cl prefix required)",
  },
  {
    flag: "-march=nehalem",
    when: c => c.x64,
    desc: "x64: Nehalem (2008) — no AVX, broadest compatibility",
  },
];

/**
 * `--hardened=on`. The same list as `HARDENING` in oven-sh/WebKit's
 * .github/scripts/lanes.mjs, which the `-hardened` prebuilts are compiled with, but for what `--guarded-pages=on` and
 * `--execute-only-start=off` add: that list has both, and here each is a flag of its own.
 */
export const hardeningFlags = [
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

// ═══════════════════════════════════════════════════════════════════════════
// GLOBAL COMPILER FLAGS
//   Applied to BOTH bun's own sources AND vendored deps
//   (computeDepFlags).
// ═══════════════════════════════════════════════════════════════════════════

export const branchProtectionFlag = "-mbranch-protection=pac-ret+bti";

export const globalFlags: Flag[] = [
  // ─── Cross-compilation target/sysroot ───
  // Generic — currently only Android sets these. Kept first so the
  // target triple is in effect before any arch-dependent flags.
  {
    flag: c => `--target=${c.crossTarget!}`,
    when: c => c.crossTarget !== undefined,
    desc: "Cross-compile target triple (clang is inherently a cross-compiler)",
  },
  {
    flag: c => `--sysroot=${c.sysroot!}`,
    when: c => c.sysroot !== undefined,
    desc: "Cross-compile sysroot (target libc headers + libs)",
  },
  {
    // Windows cross-compile: clang-cl can't read the VS dev shell's INCLUDE
    // env on a non-Windows host. /winsysroot points it at an xwin-style
    // splat laid out like a VS install (VC/Tools/MSVC + Windows Kits/10),
    // covering the MSVC CRT/STL and Windows SDK headers + import libs.
    // The lld-link equivalent (/winsysroot:) is added in linkerFlags below.
    flag: c => ["/winsysroot", quote(c.winsysroot!, false)],
    when: c => c.windows && c.winsysroot !== undefined,
    desc: "Windows cross-compile: MSVC CRT + Windows SDK root (xwin splat)",
  },
  {
    // Same host-GCC #include_next leak as the FreeBSD block below: on
    // amazonlinux, clang's driver injects /usr/include/c++/N even with
    // --sysroot. -nostdlibinc drops all default system include paths
    // (keeping clang's resource dir) and we add back only the NDK's three
    // dirs in the order #include_next expects: libc++ → per-arch bionic
    // → generic bionic.
    flag: c => [
      "-nostdlibinc",
      "-isystem",
      join(c.sysroot!, "usr", "include", "c++", "v1"),
      "-isystem",
      join(c.sysroot!, "usr", "include", c.arm64 ? "aarch64-linux-android" : "x86_64-linux-android"),
      "-isystem",
      join(c.sysroot!, "usr", "include"),
    ],
    when: c => c.abi === "android",
    lang: "cxx",
    desc: "Android: explicit NDK include paths only (suppress host GCC C++ detection)",
  },
  {
    flag: ["-DANDROID", "-D_FILE_OFFSET_BITS=64"],
    when: c => c.abi === "android",
    desc: "Android: platform define + 64-bit off_t (bionic defaults to 32-bit on LP32)",
  },
  {
    // On hosts with a GCC install (amazonlinux), clang's driver auto-detects
    // it and injects /usr/include/c++/N into the search list — even with
    // --sysroot, --gcc-toolchain, and -nostdinc++. That breaks #include_next
    // in the sysroot's libc++ headers. -nostdlibinc drops ALL standard system
    // include paths (host AND sysroot defaults) while keeping clang's own
    // resource dir (stddef.h etc.); we then add back only the two sysroot
    // dirs in the correct order so #include_next from c++/v1 finds usr/include.
    flag: c => [
      "-nostdlibinc",
      "-isystem",
      join(c.sysroot!, "usr", "include", "c++", "v1"),
      "-isystem",
      join(c.sysroot!, "usr", "include"),
    ],
    when: c => c.freebsd && c.sysroot !== undefined,
    lang: "cxx",
    desc: "FreeBSD: explicit sysroot include paths only (suppress host GCC C++ detection)",
  },
  {
    // C compiles don't have the host-C++-path leak, so --sysroot's default
    // search is fine — but it omits __BSD_VISIBLE when no feature-test macro
    // is set on some clang configs. Match what FreeBSD's own cc does.
    flag: "-D__BSD_VISIBLE=1",
    when: c => c.freebsd,
    desc: "FreeBSD: expose BSD typedefs (u_long etc.) in <sys/types.h>",
  },
  {
    // macOS cross-compile: C++ must see Apple's libc++ from the SDK and
    // nothing from the build host. Left to its defaults, clang prefers its
    // own toolchain libc++ headers (<llvm>/include/c++/v1) — a newer libc++
    // than the OS dylib the SDK's libc++.tbd describes, so compiles pick up
    // out-of-line symbols (e.g. std::__hash_memory, added in libc++ 19) that
    // Apple's libc++ never exports → undefined symbols at link. On CI images
    // with a host GCC install the driver also injects the host's
    // /usr/include/c++/N and /usr/include into the search list (the FreeBSD
    // block above documents the same behaviour; -nostdlibinc alone did not
    // stop it there either), which breaks the SDK headers' #include_next
    // chains. So drop every default include dir (-nostdinc) and rebuild the
    // exact list Apple's own driver uses: SDK libc++ → clang builtins → SDK
    // libc → SDK frameworks. Native darwin builds keep the default search.
    flag: c => [
      "-nostdinc",
      "-isystem",
      join(c.osxSysroot!, "usr", "include", "c++", "v1"),
      "-isystem",
      join(c.clangResourceDir!, "include"),
      "-isystem",
      join(c.osxSysroot!, "usr", "include"),
      "-iframework",
      join(c.osxSysroot!, "System", "Library", "Frameworks"),
    ],
    when: c =>
      c.darwin && c.crossTarget !== undefined && c.osxSysroot !== undefined && c.clangResourceDir !== undefined,
    lang: "cxx",
    desc: "macOS cross: only the SDK's (Apple) libc++/libc/framework headers + clang builtins",
  },

  {
    // Emit the address-significance table (__DATA,__llvm_addrsig) so
    // ld64.lld's --icf=safe knows which functions never have their address
    // taken and can be folded without breaking pointer-identity comparisons
    // (the same table -faddrsig emits by default on ELF for the Linux
    // -Wl,-icf=safe). Cross-only: lld consumes the section and drops it
    // from the output, but Apple's ld doesn't know it and would copy ~8
    // bytes of dead __DATA per TU into the native binary — and `strip`
    // won't remove a regular data section post-link. Flip the predicate to
    // plain `c.darwin` once someone confirms on a Mac that Apple's ld
    // discards it.
    flag: "-faddrsig",
    when: c => c.darwin && c.crossTarget !== undefined,
    desc: "macOS cross: address-significance table for the linker's safe ICF",
  },

  // ─── CPU target ───
  ...cpuTargetFlags,
  {
    // rustc's default for the target, so without it LTO inlines no Rust into C++. Also in WebKit's `MARCH_FLAG`.
    flag: "/clang:-moutline-atomics",
    when: c => c.windows && c.arm64,
    desc: "ARM64 Windows: LSE atomics where the CPU has them, as clang does by itself for the other ARM64 targets",
  },
  {
    // CMake auto-added these via CMAKE_OSX_DEPLOYMENT_TARGET/CMAKE_OSX_SYSROOT;
    // we must add explicitly. Without this, clang/ld64 default to the host SDK
    // version — CI builds get minos=15.0, breaking macOS 13/14 users at launch.
    flag: c => [`-mmacosx-version-min=${c.osxDeploymentTarget!}`, "-isysroot", c.osxSysroot!],
    when: c => c.darwin && c.osxDeploymentTarget !== undefined && c.osxSysroot !== undefined,
    desc: "macOS deployment target + SDK (sets LC_BUILD_VERSION minos)",
  },

  // ─── MSVC runtime (Windows) ───
  {
    flag: "/MTd",
    when: c => c.windows && c.debug,
    desc: "Static debug MSVC runtime",
  },
  {
    flag: "/MT",
    when: c => c.windows && c.release,
    desc: "Static MSVC runtime",
  },
  {
    flag: "/U_DLL",
    when: c => c.windows,
    desc: "Undefine _DLL (we link statically)",
  },

  // ─── Optimization ───
  {
    // cmake's Release/RelWithDebInfo build types append this to
    // CMAKE_<LANG>_FLAGS_<TYPE> automatically. Deps only see globalFlags, so
    // it must be here — otherwise every assert() in boringssl/lsquic/etc.
    // stays live in release. (bun's own NDEBUG in `defines` below is
    // redundant after this, but harmless.)
    flag: "-DNDEBUG",
    when: c => c.release,
    desc: "Disable libc assert() (release builds, direct deps included)",
  },
  {
    flag: "-O0",
    when: c => c.unix && c.debug,
    desc: "No optimization (debug)",
  },
  {
    flag: "/Od",
    when: c => c.windows && c.debug,
    desc: "No optimization (debug)",
  },
  {
    flag: "-Os",
    when: c => c.unix && c.smol,
    desc: "Optimize for size (MinSizeRel)",
  },
  {
    flag: "/Os",
    when: c => c.windows && c.smol,
    desc: "Optimize for size (MinSizeRel)",
  },
  {
    flag: "-O3",
    when: c => c.unix && c.release && !c.smol,
    desc: "Optimize for speed",
  },
  {
    flag: "/O2",
    when: c => c.windows && c.release && !c.smol,
    desc: "Optimize for speed (MSVC /O2 ≈ clang -O2)",
  },

  // ─── Debug info ───
  {
    flag: "/Z7",
    when: c => c.windows,
    desc: "Emit debug info into .obj (no .pdb during compile)",
  },
  {
    flag: "-gdwarf-4",
    when: c => c.darwin,
    desc: "DWARF 4 debug info (dsymutil-compatible)",
  },
  {
    // Must stay ahead of the -gN entries below: every -g flag clang sees
    // resets the debug-info level, and -glldb (like plain -g) selects the
    // full standalone kind. With it after -g1, release cc1 invocations got
    // -debug-info-kind=standalone (check with -###) and every release TU,
    // deps included, emitted full DWARF: 98% of the ~1.7 GB of objects bun's
    // own C++ produced in a release build, 740 MB of .debug_* in bun-profile.
    // test/internal/build-debug-info-flags.test.ts pins the order.
    flag: "-glldb",
    when: c => c.unix,
    desc: "Tune debug info for LLDB (before the level flags; the last -g flag wins)",
  },
  {
    // Nix LLVM doesn't support zstd — but we target standard distros.
    // Nix users can override via profile if needed.
    flag: ["-g3", "-gz=zstd"],
    when: c => c.unix && c.debug && c.debugInfo === "full",
    desc: "Full debug info, zstd-compressed",
  },
  {
    flag: ["-g", "-gz=zstd"],
    when: c => c.unix && c.release && c.debugInfo === "full",
    desc: "Full debug info (types and variables) where no LTO link has to carry it: asan, assertions, --lto=off",
  },
  {
    // -glldb implies -fstandalone-debug: every TU emits the definition of
    // every type it can see, i.e. the whole JSC/WTF universe the PCH pulls
    // in, again. Homing (clang's default on Linux) emits a type once, in the
    // TU that defines its constructor or vtable, so bun's types come from
    // bun's own objects and JSC's from the WebKit prebuilt, which carries its
    // own DWARF. Same types and variables in the debugger; BunObject.cpp
    // measured 8.2s -> 5.35s to compile (the line-tables-only build of the
    // same file is 5.25s), object 9.0 MB -> 5.2 MB. Irrelevant to the LTO
    // builds: line tables (-g1 below) carry no type definitions either way.
    flag: "-fno-standalone-debug",
    when: c => c.unix && c.debugInfo === "full",
    desc: "Emit each type's debug info once, where it is defined, instead of in every TU",
  },
  {
    // The bitcode carries the debug info through the ThinLTO link, which is the longest step of a CI build; the -lto WebKit prebuilts make the same trade.
    flag: "-g1",
    when: c => c.unix && c.debugInfo === "lines",
    desc: "Line tables only (backtraces and symbolication; no types): LTO builds, --debug-info=lines",
  },
  {
    flag: "-g0",
    when: c => c.unix && c.debugInfo === "none",
    desc: "No debug info (--debug-info=none: the symbol table still names every function)",
  },

  // ─── ASAN (global — passed to deps so they link against the same runtime) ───
  // Unlike UBSan (bun-target-only below), ASAN must be global: the runtime
  // library has to match across all linked objects or you get crashes at init.
  {
    flag: "-fsanitize=address",
    when: c => c.asan,
    desc: "AddressSanitizer (also forwarded to deps for ABI consistency)",
  },
  {
    // clang's default, `runtime`, gives every function with an instrumented
    // local a second prologue that moves the frame to ASAN's heap-backed fake
    // stack when `detect_stack_use_after_return` is on. JSC's conservative GC
    // scan cannot see a frame there, so `__asan_default_options`
    // (src/runtime/bin_entry/mod.rs) turns the option off and that prologue
    // never runs. `never` does not emit it. rust.ts passes the LLVM option
    // behind this flag to rustc, which has no flag of its own for it.
    flag: "-fsanitize-address-use-after-return=never",
    when: c => c.asan,
    desc: "ASAN: compile out the fake-stack (stack-use-after-return) instrumentation",
  },

  // ─── C++ language behavior ───
  {
    flag: "-fno-exceptions",
    when: c => c.unix,
    desc: "Disable C++ exceptions",
  },
  {
    flag: "/EHs-c-",
    when: c => c.windows,
    desc: "Disable C++ exceptions (MSVC: s- disables C++, c- disables C)",
  },
  {
    flag: "-fno-c++-static-destructors",
    when: c => c.unix,
    lang: "cxx",
    desc: "Skip static destructors at exit (JSC assumes this)",
  },
  {
    // /clang: (not -Xclang): /clang: passes to the driver, -Xclang to cc1.
    flag: "/clang:-fno-c++-static-destructors",
    when: c => c.windows,
    lang: "cxx",
    desc: "Skip static destructors at exit (clang-cl syntax)",
  },
  {
    flag: "-fno-rtti",
    when: c => c.unix,
    lang: "cxx",
    desc: "Disable RTTI (no dynamic_cast/typeid)",
  },
  {
    flag: "/GR-",
    when: c => c.windows,
    desc: "Disable RTTI (MSVC syntax)",
  },

  // ─── Frame pointers (needed for profiling/backtraces) ───
  {
    flag: ["-fno-omit-frame-pointer", "-mno-omit-leaf-frame-pointer"],
    when: c => c.unix,
    desc: "Keep frame pointers (for profiling and backtraces)",
  },

  // ─── Hardening policy (stated, so a distro clang's vendor defaults don't decide) ───
  {
    // Arch/Alpine/Fedora/Ubuntu package clang with -fstack-protector-strong on
    // by default; apt.llvm.org (CI) and upstream builds don't. Off: what bun
    // has always shipped on Linux, FreeBSD and Android, and a canary
    // load+check in most JSC frames is not free.
    flag: "-fno-stack-protector",
    when: c => c.unix && !c.darwin && !c.hardened,
    desc: "No stack protector (pin the toolchain-independent default)",
  },
  {
    flag: [branchProtectionFlag, "-DENABLE_RETURN_ADDRESS_SIGNING=1", "-DENABLE_BRANCH_TARGET_IDENTIFICATION=1"],
    when: usesBranchProtection,
    desc: "Sign return addresses and emit BTI, as the WebKit prebuilt does (BRANCH_PROTECTION in its lanes.mjs)",
  },
  {
    flag: "-DBUN_HARDENED_MALLOC=1",
    when: c => c.hardenedMalloc,
    desc: "Kinds of memory have addresses of their own",
  },
  {
    flag: "-DENABLE_AOT_GUARDED_PAGES=1",
    when: c => c.guardedPages,
    desc: "What a compiled program maps for good lies between two pages without access, each mapping at a random address of its own",
  },
  {
    flag: "-DBUN_REFUSES_EXECUTE_ONLY_START=1",
    when: c => !c.executeOnlyStart,
    desc: "A compiled program that cannot open its own file exits at start, and nothing moves what its loader mapped",
  },
  {
    flag: computeHardeningFlags,
    when: c => c.hardened,
    desc: "Stack protector, checked libc calls (in an optimized build without ASan), stack clash protection, zeroed locals up to 4 KB, no assumptions from undefined behavior, traps on an index outside a fixed-size array, libstdc++ assertions, position-independent code",
  },
  {
    // Every clang turns the protector on for a Darwin target (level 1, what
    // -fstack-protector asks for), the cross-compiling CI one included, so
    // that is what bun has always shipped on macOS: about 1,250 functions of
    // bun's own C/C++ and the vendored deps carry a canary there, as the
    // WebKit prebuilt's do.
    flag: "-fstack-protector",
    when: c => c.darwin,
    desc: "Stack protector on macOS (clang's default for Darwin targets, stated)",
  },
  {
    // clang-cl drops /Oy- on x64 and keeps only non-leaf frames on arm64
    flag: ["/clang:-fno-omit-frame-pointer", "/clang:-mno-omit-leaf-frame-pointer"],
    when: c => c.windows,
    desc: "Keep frame pointers (for profiling and backtraces)",
  },

  // ─── Visibility ───
  {
    flag: "-fvisibility=hidden",
    when: c => c.unix,
    desc: "Hidden symbol visibility (explicit exports only)",
  },
  {
    flag: "-fvisibility-inlines-hidden",
    when: c => c.unix,
    lang: "cxx",
    desc: "Hidden visibility for inline C++ member functions",
  },

  // ─── Unwinding / exception tables ───
  // These go together: -fno-unwind-tables at compile, --no-eh-frame-hdr at
  // link (release glibc), and strip -R .eh_frame at post-link (release glibc).
  // See linkerFlags and stripFlags below — kept adjacent intentionally.
  {
    flag: ["-fno-unwind-tables", "-fno-asynchronous-unwind-tables"],
    when: c => c.unix,
    desc: "Skip unwind tables (we don't use C++ exceptions)",
  },

  // ─── Sections (enables dead-code stripping at link) ───
  {
    flag: "-ffunction-sections",
    when: c => c.unix,
    desc: "One section per function (for --gc-sections)",
  },
  {
    flag: "/Gy",
    when: c => c.windows,
    desc: "One section per function (COMDAT folding)",
  },
  {
    flag: "-fdata-sections",
    when: c => c.unix,
    desc: "One section per data item (for --gc-sections)",
  },
  {
    flag: "/Gw",
    when: c => c.windows,
    desc: "One section per data item",
  },
  {
    // Address-significance table: what lld's --icf=safe reads. Only where an
    // lld links the result: darwin cross targets get it from their own entry
    // above, and a native macOS link goes through Apple's ld, which does no
    // ICF with it and warns about the section instead ("alignment (1) of
    // atom 'anon-N' is too small and may result in unaligned pointers").
    flag: "-faddrsig",
    when: c => (c.debug && c.linux) || (c.release && (c.linux || c.freebsd)),
    desc: "Emit address-significance table (enables safe ICF)",
  },

  // ─── Windows-specific codegen ───
  {
    flag: "/GF",
    when: c => c.windows,
    desc: "String pooling (merge identical string literals)",
  },
  {
    flag: "/GA",
    when: c => c.windows,
    desc: "Optimize TLS access (assume vars defined in executable)",
  },

  // ─── Linux-specific codegen ───
  {
    flag: "-fno-semantic-interposition",
    when: c => c.linux,
    desc: "Assume no symbol interposition (enables more inlining across TUs)",
  },

  // ─── Hardening (assertions builds) ───
  {
    flag: "-fno-delete-null-pointer-checks",
    when: c => c.assertions,
    desc: "Don't optimize out null checks (hardening)",
  },

  // ─── Diagnostics ───
  {
    flag: "-fdiagnostics-color=always",
    when: c => c.unix,
    desc: "Colored compiler errors",
  },
  {
    flag: "-ferror-limit=100",
    when: c => c.unix,
    desc: "Stop after 100 errors",
  },
  {
    flag: "/clang:-ferror-limit=100",
    when: c => c.windows,
    desc: "Stop after 100 errors (clang-cl syntax)",
  },

  // ─── LTO (compile-side) ───
  {
    // Thin, not full: each .o carries a per-module summary so the link runs
    // the LTO backends in parallel (and could cache them) instead of merging
    // every module into one serial multi-gigabyte regular-LTO partition. The
    // WebKit macos -lto prebuilts and rustc's -Clinker-plugin-lto bitcode are
    // both ThinLTO-summaried, so this makes the whole link one uniform
    // ThinLTO graph with cross-module importing across C++/Rust/JSC
    // boundaries. All platforms now use ThinLTO (the linux JSC ThinLTO
    // miscompile was fixed in the WebKit prebuilt).
    flag: "-flto=thin",
    when: c => c.unix && c.lto,
    desc: "Thin link-time optimization",
  },
  {
    // Windows (cross) uses ThinLTO like darwin: clang-cl accepts -flto=thin
    // directly (core option), the WebKit windows -lto prebuilts are
    // ThinLTO-summaried bitcode, and rustc's -Clinker-plugin-lto bitcode is
    // too, so lld-link runs one uniform ThinLTO graph with cross-language
    // importing. lld-link does LTO automatically when it sees bitcode
    // inputs — no link-side -flto spelling exists or is needed there.
    flag: "-flto=thin",
    when: c => c.windows && c.lto,
    desc: "Thin link-time optimization (clang-cl)",
  },
  {
    // A `c-function` of src/trim/features is cut where it is defined. ThinLTO inlines a small one into its callers in
    // other files, also into Rust: then no function is left to cut, and all that it calls stays with the callers.
    // The attribute has to be in the bitcode: the pipeline that the link runs does not read the option.
    flag: keepTrimmedFunctions,
    when: c => c.trimmable && c.lto,
    lang: "c",
    desc: "Keep the C functions that trimming cuts as functions",
  },
  {
    // Unix only (not windows): on COFF, whole-program vtable opt drops
    // vtable symbols that associative COMDAT sections still name as their
    // parent and the LTO codegen aborts ("Associative COMDAT symbol
    // '??_7...' does not exist"). The WebKit windows -lto prebuilts are
    // built without it for the same reason.
    flag: ["-fforce-emit-vtables", "-fwhole-program-vtables"],
    when: c => c.unix && c.lto,
    lang: "cxx",
    desc: "Enable devirtualization across whole program (LTO only)",
  },
  {
    // Every summaried bitcode module in the link must agree on the
    // EnableSplitLTOUnit flag or lld dies with "inconsistent LTO Unit
    // splitting". -fwhole-program-vtables (above) defaults the split ON for
    // C++ on ELF targets but it's a cxx-only flag, so the C modules
    // (lsquic, boringssl's .c files, ...) would disagree. Force it
    // OFF everywhere instead of on: split LTO units shunt every module's
    // vtables + type metadata into a merged regular-LTO half — a serial
    // merged module, which is exactly what ThinLTO is supposed to avoid.
    // The type hierarchy goes into the per-module ThinLTO summaries instead
    // (typeidCompatibleVTable entries) and whole-program devirtualization
    // runs in index-based mode via --lto-whole-program-visibility at link
    // time. 0 is also the default for rustc, for Apple targets, and for the
    // WebKit -lto prebuilts, so this is the configuration that can't drift.
    flag: "-fno-split-lto-unit",
    when: c => c.lto,
    desc: "Index-based WPD: keep type metadata in the ThinLTO summaries, no regular-LTO half",
  },

  // ─── PGO (compile-side) ───
  {
    flag: c => `-fprofile-generate=${c.pgoGenerate}`,
    when: c => c.unix && !!c.pgoGenerate,
    desc: "IR PGO: instrument for profile generation",
  },
  {
    flag: c => [
      `-fprofile-use=${c.pgoUse}`,
      "-Wno-profile-instr-out-of-date",
      "-Wno-profile-instr-unprofiled",
      "-Wno-backend-plugin",
    ],
    when: c => c.unix && !!c.pgoUse,
    desc: "IR PGO: optimize with profile data",
  },

  // ─── Path remapping (CI reproducibility) ───
  {
    flag: c => [
      `-ffile-prefix-map=${c.cwd}=.`,
      `-ffile-prefix-map=${c.vendorDir}=vendor`,
      `-ffile-prefix-map=${c.cacheDir}=cache`,
    ],
    when: c => c.unix && c.ci,
    desc: "Remap source paths in debug info (reproducible builds)",
  },
];

// ═══════════════════════════════════════════════════════════════════════════
// BUN-ONLY COMPILER FLAGS
//   Applied ONLY to bun's own .c/.cpp files, NOT forwarded to deps.
//   This is where -Werror, sanitizer flags, and bun-specific tweaks live.
// ═══════════════════════════════════════════════════════════════════════════

export const bunOnlyFlags: Flag[] = [
  {
    flag: "-DBUN_LOCKED_ENVIRONMENT=1",
    when: c => c.lockEnvironment,
    desc: "Hardened: an executable compiled ahead of time takes a short list of BUN_JSC_* options and starts with no other",
  },
  {
    flag: "-DBUN_SAFE_STACK=1",
    when: c => usesSafeStack(c),
    desc: "Hardened: every thread gets the second stack that what is compiled with SafeStack keeps its arrays on",
  },

  // ─── Build profiling ───
  {
    flag: "-ftime-trace",
    when: c => c.timeTrace,
    lang: "cxx",
    desc: "Emit per-TU Chrome-trace JSON next to each .o (analyze with ClangBuildAnalyzer)",
  },

  // ─── Language standard ───
  // Not in globalFlags because deps set their own standard (WebKit itself is
  // -std=c++23, as its cmake builds it; the GNU-extensions dialect differs in
  // accepted syntax and predefined macros, not ABI).
  {
    flag: "-std=gnu++23",
    when: c => c.linux || c.freebsd,
    lang: "cxx",
    desc: "C++23 with GNU extensions",
  },
  {
    flag: "-std=c++23",
    when: c => c.darwin,
    lang: "cxx",
    desc: "C++23 standard",
  },
  {
    flag: "/std:c++23preview",
    when: c => c.windows,
    lang: "cxx",
    desc: "C++23 standard (MSVC flag for clang-cl)",
  },
  // C standard: gnu17 on unix (cmake: C_STANDARD 17 with C_EXTENSIONS
  // default ON → -std=gnu17). Can't go to C23 — MSVC doesn't support it.
  // Most .c files are usockets, which would compile fine without,
  // but explicit is better than compiler-default drift.
  {
    flag: "-std=gnu17",
    when: c => c.unix,
    lang: "c",
    desc: "C17 with GNU extensions (matches cmake's C_STANDARD 17 + default C_EXTENSIONS)",
  },
  {
    flag: "/std:c17",
    when: c => c.windows,
    lang: "c",
    desc: "C17 standard (MSVC-mode flag for clang-cl; no GNU extensions in MSVC mode)",
  },

  // ─── Sanitizers (bun only — deps would break with -Werror + UBSan) ───
  // Note: -fsanitize=address is in globalFlags (deps need ABI consistency).
  // UBSan is bun-only because it's stricter and vendored code often violates it.
  // Enabled: debug builds (non-musl — musl's implementation hits false positives),
  // and release-asan builds (if you're debugging memory you want UBSan too).
  // Darwin cross-compiles are excluded: the UBSan runtime dylib for macOS
  // isn't shipped by the Linux LLVM toolchain, so the link would fail.
  {
    flag: [
      "-fsanitize=null",
      "-fno-sanitize-recover=all",
      "-fsanitize=bounds",
      "-fsanitize=return",
      "-fsanitize=nullability-arg",
      "-fsanitize=nullability-assign",
      "-fsanitize=nullability-return",
      "-fsanitize=returns-nonnull-attribute",
      "-fsanitize=unreachable",
    ],
    when: c =>
      c.unix &&
      !(c.darwin && c.crossTarget !== undefined) &&
      ((c.debug && c.abi !== "musl" && c.abi !== "android" && !c.freebsd) || (c.release && c.asan)),
    desc: "Undefined-behavior sanitizers",
  },
  {
    flag: c => [...fuzzilliCoverageFlags(c), "-DFUZZILLI_ENABLED"],
    when: c => c.fuzzilli,
    desc: "Fuzzilli coverage instrumentation",
  },

  // ─── Bun-target-specific ───
  {
    flag: ["-fconstexpr-steps=6000000", "-fconstexpr-depth=54"],
    when: c => c.unix,
    lang: "cxx",
    desc: "Raise constexpr limits (JSC uses heavy constexpr; under ASSERT_ENABLED, ASCIILiteral::fromLiteralUnsafe constexpr-validates the largest embedded builtin source in InternalModuleRegistryConstants.h char by char)",
  },
  {
    flag: ["-fno-pic", "-fno-pie"],
    when: c => c.unix && c.abi !== "android" && !c.hardened,
    desc: "No position-independent code (we're a final executable)",
  },
  {
    flag: "-fPIC",
    when: c => c.abi === "android",
    desc: "Android requires PIE since API 21; bionic's loader rejects non-PIE",
  },

  // ─── Warnings-as-errors (unix) ───
  {
    flag: [
      "-Werror=return-type",
      "-Werror=return-stack-address",
      "-Werror=implicit-function-declaration",
      "-Werror=uninitialized",
      "-Werror=conditional-uninitialized",
      "-Werror=suspicious-memaccess",
      "-Werror=int-conversion",
      "-Werror=nonnull",
      "-Werror=move",
      "-Werror=sometimes-uninitialized",
      "-Wno-c++23-lambda-attributes",
      "-Wno-nullability-completeness",
      "-Wno-character-conversion",
      "-Werror",
    ],
    when: c => c.unix,
    desc: "Treat most warnings as errors; suppress known-noisy ones",
  },
  {
    // Debug adds -Werror=unused; release omits it (vars used only in ASSERT).
    // unused-lambda-capture: JavaScriptCore's AssemblyHelpers.h captures `this` in generic lambdas.
    flag: ["-Werror=unused", "-Wno-unused-function", "-Wno-unused-lambda-capture"],
    when: c => c.unix && c.debug,
    desc: "Warn on unused vars in debug (catches dead code)",
  },
  {
    // Windows: suppress noisy warnings from headers we don't control
    flag: [
      "-Wno-nullability-completeness",
      "-Wno-inconsistent-dllimport",
      "-Wno-incompatible-pointer-types",
      "-Wno-deprecated-declarations",
      "-Wno-character-conversion",
    ],
    when: c => c.windows,
    desc: "Suppress noisy warnings from system/dependency headers",
  },
];

// ═══════════════════════════════════════════════════════════════════════════
// PREPROCESSOR DEFINES
//   -D flags passed to every bun compilation unit.
// ═══════════════════════════════════════════════════════════════════════════

export const defines: Flag[] = [
  // ─── Always on ───
  {
    flag: [
      "_HAS_EXCEPTIONS=0",
      "STATICALLY_LINKED_WITH_JavaScriptCore=1",
      "BUILDING_WITH_CMAKE=1",
      "JSC_OBJC_API_ENABLED=0",
      "NAPI_EXPERIMENTAL=ON",
      "NODE_API_EXPERIMENTAL_NOGC_ENV_OPT_OUT=1",
      "NOMINMAX",
      "BUILDING_JSCONLY__",
    ],
    desc: "Core bun defines (always on)",
  },
  {
    // Shell-escaped quotes so clang receives literal quotes in the define
    // (the preprocessor needs the string to be "26.3.0", not bare 26.3.0).
    flag: c => `REPORTED_NODEJS_VERSION=\\"${c.nodejsVersion}\\"`,
    desc: "Node.js version string reported by process.version",
  },
  {
    flag: c => `REPORTED_NODEJS_ABI_VERSION=${c.nodejsAbiVersion}`,
    desc: "Node.js ABI version (process.versions.modules)",
  },
  {
    flag: c => `REPORTED_NODEJS_V8_VERSION=\\"${c.nodejsV8Version}\\"`,
    desc: "V8 version string (process.versions.v8)",
  },
  {
    // Hardcoded ON — experimental flag not exposed in config
    flag: "USE_BUN_MIMALLOC=1",
    desc: "Use mimalloc as default allocator",
  },

  // ─── Config-dependent ───
  {
    flag: "ASSERT_ENABLED=1",
    when: c => c.assertions,
    desc: "Enable runtime assertions",
  },
  {
    flag: "BUN_DEBUG=1",
    when: c => c.debug,
    desc: "Enable debug-only code paths",
  },
  {
    flag: "LIBUS_SOCKET_FAULT_INJECTION=1",
    when: c => c.socketFaultInjection,
    desc: "Compile usockets bsd_* syscall fault-injection hooks (runtime-armed via bun:internal-for-testing)",
  },
  {
    flag: "BUN_DISALLOW_CODE_GENERATION_FROM_STRINGS=1",
    when: c => !c.codeGenerationFromStrings,
    desc: "--disallow-code-generation-from-strings=strict as a compile-time constant",
  },
  {
    flag: "BUN_DISABLE_WEBASSEMBLY=1",
    when: c => !c.webAssembly,
    desc: "No WebAssembly global: JSC's useWasm option is always false",
  },
  {
    flag: "BUN_DISABLE_SHADOW_REALM=1",
    when: c => !c.shadowRealm,
    desc: "No ShadowRealm global: JSC's useShadowRealm option is always false",
  },
  {
    flag: "BUN_DISABLE_FFI=1",
    when: c => !c.ffi,
    desc: "bun:ffi calls no native function",
  },
  {
    // slash(): path becomes a C string literal — `\U` would be a unicode escape.
    flag: c => `BUN_DYNAMIC_JS_LOAD_PATH=\\"${slash(join(c.buildDir, "js"))}\\"`,
    when: c => c.debug && !c.ci,
    desc: "Hot-reload built-in JS from build dir (dev convenience)",
  },
  {
    // Standard define that disables assert() in libc headers. CMake adds
    // this automatically for Release builds; we do it explicitly.
    flag: "NDEBUG",
    when: c => c.release,
    desc: "Disable libc assert() (release builds)",
  },

  // ─── Platform ───
  {
    flag: "_DARWIN_NON_CANCELABLE=1",
    when: c => c.darwin,
    desc: "Use non-cancelable POSIX calls on Darwin",
  },
  {
    flag: ["WIN32", "_WINDOWS", "WIN32_LEAN_AND_MEAN=1", "_CRT_SECURE_NO_WARNINGS", "BORINGSSL_NO_CXX=1"],
    when: c => c.windows,
    desc: "Standard Windows defines + disable CRT security warnings",
  },
  {
    flag: "U_STATIC_IMPLEMENTATION",
    when: c => c.windows,
    desc: "ICU static linkage (without this: ABI mismatch → STATUS_STACK_BUFFER_OVERRUN)",
  },
  {
    flag: "U_DISABLE_RENAMING=1",
    when: c => c.darwin,
    desc: "Disable ICU symbol renaming (using system ICU)",
  },
  {
    flag: "BUN_SYSTEM_ICU=1",
    when: usesIcuOfLinuxSystem,
    desc: "src/icu is empty, so ICU's version is not checked against it",
  },

  // ─── Feature toggles ───
  {
    flag: "LAZY_LOAD_SQLITE=0",
    when: c => c.staticSqlite,
    desc: "SQLite statically linked",
  },
  {
    flag: "LAZY_LOAD_SQLITE=1",
    when: c => !c.staticSqlite,
    desc: "SQLite loaded at runtime",
  },
];

// ═══════════════════════════════════════════════════════════════════════════
// LINKER FLAGS
//   For the final bun executable link step only.
// ═══════════════════════════════════════════════════════════════════════════

export const linkerFlags: Flag[] = [
  // ─── Sanitizers ───
  {
    flag: "-fsanitize=address",
    when: c => c.unix && c.asan,
    desc: "Link ASAN runtime",
    toolchain: true,
  },
  {
    flag: "-fsanitize=null",
    when: c =>
      c.unix &&
      c.debug &&
      c.abi !== "musl" &&
      c.abi !== "android" &&
      !c.freebsd &&
      !(c.darwin && c.crossTarget !== undefined),
    desc: "Link UBSan runtime",
  },
  {
    flag: "-fsanitize=null",
    when: c => c.unix && c.release && c.asan,
    desc: "Link UBSan runtime (release-asan)",
  },
  {
    flag: "-fsanitize-coverage=trace-pc-guard",
    when: c => c.fuzzilli,
    desc: "Link fuzzilli coverage runtime",
  },

  // ─── LTO (link-side) ───
  {
    // Whole-program devirtualization needs two things: the type hierarchy in
    // the ThinLTO summaries (compile-side -fwhole-program-vtables with
    // -fno-split-lto-unit) and the linker's assertion that every derived
    // class is visible in this link — without the visibility upgrade WPD
    // only fires for classes explicitly annotated [[clang::lto_visibility]],
    // i.e. never. A static executable that only dlopens C-ABI addons (NAPI)
    // satisfies the whole-program assumption. ld64.lld has no named option
    // for this; -mllvm reaches the underlying cl::opt directly.
    flag: ["-Wl,-mllvm,-whole-program-visibility"],
    when: c => c.darwin && c.lto,
    desc: "Enable index-based whole-program devirtualization at link time",
  },
  {
    // ELF spelling of the entry above. The WebKit -lto prebuilts carry the
    // !type/!vcall_visibility metadata (built with -fwhole-program-vtables),
    // so this upgrades JSC/WTF's exported classes to hidden LTO visibility
    // and lets WPD fire on them, not just on our -fvisibility=hidden classes.
    flag: ["-Wl,--lto-whole-program-visibility"],
    when: c => c.unix && !c.darwin && c.lto,
    desc: "Enable index-based whole-program devirtualization at link time (lld ELF)",
  },
  {
    flag: ["-flto=thin", "-fwhole-program-vtables", "-fforce-emit-vtables"],
    when: c => c.unix && c.lto,
    desc: "LTO at link time (matches compile-side -flto=thin)",
  },
  {
    // Said to lld itself. A link-line `-O` reaches lld only through the clang driver, only on ELF, and only beside
    // `-flto` (as -plugin-opt=O<n>), which a link whose LTO covers the Rust crates alone does not pass; the Darwin
    // driver forwards none at all.
    flag: c => [`-Wl,--lto-O${ltoLevel(c)}`, `-Wl,--lto-CGO${ltoLevel(c)}`],
    when: c => c.unix && linkRunsLto(c) && linksWithLld(c) && !c.smol,
    desc: "LTO level: IR pipeline and code generation (lld)",
  },
  {
    // By default the inliner still takes a callee of up to 45 cost units at a call site it knows is cold: behind
    // [[unlikely]], or on the way to a crash. Across the whole program that copies out-of-line slow paths into every
    // caller: VM::hasExceptionsAfterHandlingTraps() alone was 0.8 MB behind RETURN_IF_EXCEPTION. At 0 a cold call
    // site takes only what is cheaper than the call. -0.9 MB on linux-x64, no instructions more.
    flag: "-Wl,-mllvm,-inline-cold-callsite-threshold=0",
    when: c => c.unix && linkRunsLto(c) && linksWithLld(c),
    desc: "LTO: inline at a cold call site only what is cheaper than the call (lld)",
  },
  {
    flag: "-Os",
    when: c => c.unix && c.lto && c.smol,
    desc: "LTO codegen at -Os (matches compile-side opt level)",
  },
  {
    // rustc compiles Android's thread-locals as emulated TLS (its target spec: bionic has ELF TLS from API 29 and
    // bun targets 28). That is an option of rustc's code generator, not something the bitcode carries, and here
    // the linker generates the crates' code. Without it the Rust thread-locals become a PT_TLS segment and, on
    // x86_64, calls to __tls_get_addr, which an API 28 device cannot load; the C/C++ side stays emulated, as clang
    // does for this triple. clang's own spelling for an LTO link is -plugin-opt=-emulated-tls.
    flag: "-Wl,-mllvm,-emulated-tls",
    when: c => linkLtoIsRustOnly(c) && c.abi === "android",
    desc: "Rust-only LTO in the link: emulated TLS, as rustc generates for Android",
  },

  {
    flag: c => (icfMode(c) === "safe" ? "/OPT:SAFEICF" : "/OPT:NOICF"),
    when: c => c.windows,
    desc: "Identical-code-folding (safe in release)",
    toolchain: true,
  },
  {
    flag: c => [`/opt:lldlto=${ltoLevel(c)}`, `/opt:lldltocgo=${ltoLevel(c)}`],
    when: c => c.windows && linkRunsLto(c),
    desc: "LTO level: IR pipeline and code generation (lld-link)",
  },
  {
    flag: "/mllvm:-inline-cold-callsite-threshold=0",
    when: c => c.windows && linkRunsLto(c),
    desc: "LTO: inline at a cold call site only what is cheaper than the call (lld-link)",
  },

  // ─── PGO (link-side) ───
  {
    flag: c => `-fprofile-generate=${c.pgoGenerate}`,
    when: c => c.unix && !!c.pgoGenerate,
    desc: "IR PGO: link profiling runtime",
  },
  {
    flag: c => `-fprofile-use=${c.pgoUse}`,
    when: c => c.unix && !!c.pgoUse,
    desc: "IR PGO: LTO+PGO at link time",
  },

  // ─── Windows ───
  {
    // Explicit machine type — clang-cl's driver does not reliably forward
    // its default target to lld-link when invoked as a pure link driver
    // (no source inputs, /link separator), so on arm64 lld-link would
    // autodetect x64 and reject every arm64 input. CMake's Windows-MSVC
    // platform module always set /machine: from CMAKE_SYSTEM_PROCESSOR,
    // which is why the CMake build never needed this in BuildBun.cmake.
    flag: c => `/machine:${c.arm64 ? "arm64" : "x64"}`,
    when: c => c.windows,
    desc: "Target machine type for lld-link (required on arm64; x64 hosts default correctly but explicit is harmless)",
    toolchain: true,
  },
  {
    // Serviced UCRT overlay: an explicit /libpath: is searched before the
    // /winsysroot-derived paths, so its libucrt.lib/ucrt.lib win over the
    // splat's stale copies (see UCRT_SERVICING_VERSION in winsysroot.ts —
    // the VS-manifest payload xwin downloads carries an ancient arm64 UCRT
    // with broken printf formatting).
    flag: c => quote(`/libpath:${ucrtServicingLibDir(c)!}`, false),
    when: c => c.windows && c.host.os !== "windows",
    desc: "Windows cross-compile: serviced Universal CRT static libs (SDK NuGet) override the splat's",
    toolchain: true,
  },
  {
    // Windows cross-compile: these ldflags go after /link, straight to
    // lld-link, which doesn't see the compile-side `/winsysroot` from
    // globalFlags — repeat it in lld-link's own spelling so the MSVC CRT
    // and Windows SDK import libraries (libcmt, kernel32, ...) are found
    // without a VS dev shell's LIB env.
    flag: c => quote(`/winsysroot:${c.winsysroot!}`, false),
    when: c => c.windows && c.winsysroot !== undefined,
    desc: "Windows cross-compile: MSVC CRT + Windows SDK library search root (xwin splat)",
    toolchain: true,
  },
  {
    flag: ["/STACK:0x1200000,0x200000", "/errorlimit:0"],
    when: c => c.windows,
    desc: "18MB stack reserve (JSC uses deep recursion), no error limit",
  },
  {
    flag: "/DEBUG:FULL",
    when: c => c.windows && c.debug,
    desc: "Emit PDB so the crash handler can symbolize stack traces",
  },
  {
    flag: [
      "/LTCG",
      "/OPT:REF",
      // SAFEICF (lld-specific) only folds functions whose address is never
      // taken (it honours .llvm_addrsig; objects without one — MSVC CRT
      // import libs, the prebuilt ICU data — are treated conservatively), so
      // JSC ClassInfo native constructors — stored as pointers and compared
      // for identity — stay distinct. /OPT:ICF (aggressive) folded
      // callBigIntConstructor with constructBigInt → "not a constructor",
      // and broke expect.any(Constructor); see commit 218430c731. Mirrors
      // Linux `--icf=safe`. The mode itself is the entry below.
      // String-literal tail merging (lld-specific; MSVC link.exe has no
      // equivalent). Helps .rdata the same way --icf handles .rodata.cst on ELF.
      "/OPT:lldtailmerge",
      // 512-byte section file alignment (default is 4 KB). Was present in
      // the old CMake config; harmless to page-in cost since sections
      // are few and large.
      "/FILEALIGN:0x200",
      "/DEBUG:FULL",
      "/delayload:ole32.dll",
      "/delayload:WS2_32.dll",
      "/delayload:WSOCK32.dll",
      "/delayload:ADVAPI32.dll",
      "/delayload:IPHLPAPI.dll",
      "/delayload:CRYPT32.dll",
      "/delayload:USER32.dll",
      "/delayload:OLEAUT32.dll",
      "/delayload:USERENV.dll",
    ],
    when: c => c.windows && c.release,
    desc: "Release link opts + delay-load non-critical DLLs (faster startup)",
  },
  {
    // A PE carries no symbol table — lld-link puts the names in the PDB — so
    // these two maps stand in for it on the order file's behalf (see
    // scripts/orderfile/windows-symbols.ts): the MSVC-style one lists every
    // symbol by final address under the exact name /order takes, and lld's own
    // says where each input chunk was placed, which is what tells a function
    // apart from the labels the MSVC CRT leaves on data inside its code. They
    // ship in the profile zip beside the binary, for the trace-order step
    // (.buildkite/ci.ts).
    flag: c => [`/lldmap:${slash(linkerMapPath(c))}`, `/map:${slash(symbolMapPath(c))}`],
    when: c => c.windows && writesLinkerMap(c),
    desc: "Linker maps: the order file tracer's symbol table (see windows-symbols.ts)",
  },
  {
    // lld-link's spelling of the symbol ordering file (the Linux entry below
    // explains it): one COMDAT leader name per line, laid out first in .text.
    // Every function is its own COMDAT here — /Gy for bun's C++ and for the
    // WebKit prebuilt, rustc's default function sections for the Rust side, and
    // LTO output is per-function regardless — so one trace reorders all of
    // them. /ignore:4037 is --no-warn-symbol-ordering's counterpart: the names
    // were traced from an earlier build's binary (see usesOrderFile), and each
    // one that no longer exists would otherwise be an LNK4037 warning.
    flag: c => [`/order:@${slash(orderFilePath(c))}`, "/ignore:4037"],
    when: c => c.windows && usesOrderFile(c),
    desc: "Sort startup-hot functions to the front of .text (cuts resident binary pages)",
  },

  // ─── macOS ───
  {
    flag: ["-Wl,-no_compact_unwind", `-Wl,-stack_size,${DARWIN_STACK_SIZE}`, "-fno-keep-static-consts"],
    when: c => c.darwin,
    desc: "18MB stack, skip compact unwind",
  },
  {
    // Force the linker to reserve + emit LC_CODE_SIGNATURE on arm64 cross
    // links so the post-link fixup (shims/macho-postlink.c) has a signature
    // to replace after patching the stack size — arm64 macOS refuses to exec
    // unsigned binaries. x64 deliberately ships UNSIGNED, matching the
    // native x64 build (Apple's ld only auto-signs arm64; x64 macOS runs
    // unsigned binaries fine, an ad-hoc signature buys nothing there, and
    // the CodeDirectory costs 32 bytes per 4 KB page ≈ 0.8% of the binary).
    flag: "-Wl,-adhoc_codesign",
    when: c => c.darwin && c.crossTarget !== undefined && c.arm64,
    desc: "macOS arm64 cross-link: emit an ad-hoc LC_CODE_SIGNATURE for macho-postlink to replace",
  },
  {
    // `bun build --compile` grows the __BUN placeholder segment in place and
    // can only shift the one segment nothing references by address —
    // __LINKEDIT — so __BUN must be the last content segment. Apple's ld
    // orders known segments canonically (…, __DATA_DIRTY, __BUN, __LINKEDIT),
    // but ld64.lld orders unknown segments by creation order, and the
    // -sectcreate'd __BUN is created before the input objects' __DATA_DIRTY
    // is encountered — leaving __DATA_DIRTY *between* __BUN and __LINKEDIT.
    // Growing __BUN then overlaps it (`OverlappingSegments` from
    // src/exe_format/macho.rs). Fold __DATA_DIRTY into __DATA instead: it
    // holds a single 8-byte JSC::SourceProfiler hook and is only meaningful
    // as a dyld-shared-cache page-grouping hint, which executables don't use.
    flag: "-Wl,-rename_segment,__DATA_DIRTY,__DATA",
    when: c => c.darwin && c.crossTarget !== undefined,
    desc: "macOS cross-link: keep __BUN as the last content segment so `bun build --compile` can grow it",
  },
  {
    // Identical-code folding, on top of -dead_strip: dead_strip removes
    // unreferenced functions, ICF merges duplicate ones (template/bindgen
    // instantiations, mostly). `safe` only folds functions whose address is
    // never taken, per the -faddrsig table in globalFlags — the aggressive
    // mode is what folded callBigIntConstructor into constructBigInt on
    // Windows (/OPT:ICF) and broke `expect.any()`. Matches the Linux
    // release link's -Wl,-icf=safe. lld-only: Apple's ld has no ICF, so
    // this is a cross-only divergence (smaller binary than native). The
    // prebuilt WebKit archives are compiled with -faddrsig too, so WebKit
    // code participates in the folding.
    flag: c => `-Wl,--icf=${icfMode(c)}`,
    when: c => c.darwin && linksWithLld(c),
    desc: "macOS cross-link: fold identical address-insignificant functions (release)",
  },
  {
    // -ld_new selects Apple's new linker — only meaningful (and only
    // understood) when Apple's ld driver does the link. ld64.lld (the
    // cross-link path) parses it as `-l d_new` and fails.
    flag: "-Wl,-ld_new",
    when: c => c.darwin && c.crossTarget === undefined,
    desc: "Use new Apple linker (native darwin links only)",
  },
  {
    // Cross-link from a non-darwin host: same pattern as Android/FreeBSD —
    // target triple + explicit linker. -isysroot is added by the deployment-
    // target flag below; the clang driver forwards it to ld64.lld as
    // -syslibroot. -mlinker-version≥520 makes the driver emit the modern
    // -platform_version argument ld64.lld requires (without it the driver
    // assumes an ancient host ld64 and emits nothing usable); the exact
    // value only gates driver behavior, so track a recent ld64 release.
    flag: c => [`--target=${c.crossTarget!}`, "-mlinker-version=705", `--ld-path=${c.ld}`],
    when: c => c.darwin && c.crossTarget !== undefined,
    desc: "macOS cross-link: target triple + ld64.lld + modern linker arg style",
    toolchain: true,
  },
  {
    // The `__BUN,__bun` standalone-graph placeholder (c-bindings.cpp) is a
    // 16 KB-aligned section. On x86_64, ld64.lld 16K-aligns its FILE offset
    // inside a 4K-aligned segment but not its VM span, producing
    // filesize > vmsize for the __BUN segment — an invalid Mach-O that
    // llvm-strip/dsymutil (and codesign) reject. Capping the section's
    // alignment at the x86_64 page size removes the padding asymmetry; the
    // placeholder only needs 8-byte alignment at runtime, and
    // `bun build --compile` rewrites the segment at 16 KB alignment anyway
    // (exe_format/macho.rs). arm64 uses 16 KB pages, so it's unaffected.
    flag: ["-Wl,-sectalign,__BUN,__bun,0x1000"],
    when: c => c.darwin && c.crossTarget !== undefined && c.x64,
    desc: "macOS x64 cross-link: keep the __BUN segment's filesize ≤ vmsize under ld64.lld",
  },
  {
    // Must also be passed at link: ld64 reads this to write LC_BUILD_VERSION.minos.
    // Without it, ld64 defaults to the SDK version (15.0 on CI) → binary refuses
    // to launch on macOS 13/14. globalFlags doesn't flow to ldflags, so repeat here.
    flag: c => [`-mmacosx-version-min=${c.osxDeploymentTarget!}`, "-isysroot", c.osxSysroot!],
    when: c => c.darwin && c.osxDeploymentTarget !== undefined && c.osxSysroot !== undefined,
    desc: "macOS deployment target at link (sets LC_BUILD_VERSION minos)",
    toolchain: true,
  },
  {
    flag: "-Wl,-w",
    when: c => c.darwin && c.debug,
    desc: "Suppress all linker warnings (workaround: no selective suppress for alignment warnings as of 2025-07)",
  },
  {
    flag: c => ["-dead_strip", "-dead_strip_dylibs", `-Wl,-map,${linkerMapPath(c)}`],
    when: c => c.darwin && c.release,
    desc: "Dead-code strip + emit linker map",
  },
  {
    // Mach-O keeps DWARF in the input .o files and records their paths in
    // the linked binary's debug map (N_OSO stabs); dsymutil follows the map
    // to build the .dSYM. Under LTO the "input objects" are temporaries the
    // linker deletes after the link, which would leave the debug map dangling
    // and the dSYM empty. -object_path_lto persists the LTO-codegen'd object
    // at a stable path inside the build dir and points the debug map at it.
    // The link holds bitcode with `lto` off too: the Rust crates (linkLtoIsRustOnly).
    flag: c => `-Wl,-object_path_lto,${c.buildDir}/${bunExeName(c)}.lto.o`,
    when: c => c.darwin && (c.lto || linkLtoIsRustOnly(c)),
    desc: "Persist the LTO-generated object so dsymutil can extract its DWARF into the dSYM",
  },
  {
    // Mach-O counterpart to lld's --symbol-ordering-file below:
    // <buildDir>/linker.order lists the functions bun actually executes while
    // starting up, and Apple's linker sorts them to the front of __text. Where
    // the file comes from is the same as on linux (see that entry). Unknown
    // names are silently skipped, so a stale file only costs part of the win.
    flag: c => `-Wl,-order_file,${orderFilePath(c)}`,
    when: c => c.darwin && usesOrderFile(c),
    desc: "Sort startup-hot functions to the front of __text (cuts resident binary pages)",
  },

  // ─── Linux ───
  {
    flag: c => [`--target=${c.crossTarget!}`, `--sysroot=${c.sysroot!}`],
    when: c => c.linux && c.abi !== "android" && c.crossTarget !== undefined && c.sysroot !== undefined,
    desc: "linux sysroot link (gnu: ubuntu:20.04+gcc-13; musl: alpine)",
    toolchain: true,
  },
  {
    // Wrap glibc symbols whose default version on the sysroot's glibc (2.31)
    // is > 2.17. Each __wrap_X in workaround-missing-symbols.cpp pins to the
    // 2.2.5/2.17 compat version (or a raw syscall) so the binary's verneed
    // never exceeds the floor.
    flag: [
      "exp",
      "exp2",
      "expf",
      "fcntl64",
      "getrandom",
      "gettid",
      "log",
      "log2",
      "log2f",
      "logf",
      "pow",
      "powf",
      "quick_exit",
      // libpthread/libdl → libc.so merge (2.32/2.34)
      "__libc_start_main",
      "__pthread_key_create",
      "dladdr",
      "dlerror",
      "dlsym",
      "dlvsym",
      "pthread_attr_setstack",
      "pthread_attr_setstacksize",
      "pthread_getattr_np",
      "pthread_getspecific",
      "pthread_key_create",
      "pthread_key_delete",
      "pthread_kill",
      "pthread_mutex_trylock",
      "pthread_mutexattr_destroy",
      "pthread_mutexattr_init",
      "pthread_mutexattr_settype",
      "pthread_once",
      "pthread_rwlock_destroy",
      "pthread_rwlock_rdlock",
      "pthread_rwlock_unlock",
      "pthread_rwlock_wrlock",
      "pthread_setspecific",
      // stat-family inline → real symbol (2.33)
      "fstat",
      "fstat64",
      "fstatat",
      "fstatat64",
      "mknod",
      // syscall wrappers (2.27/2.28)
      "copy_file_range",
      "memfd_create",
      "statx",
      // no older version (2.29/2.35)
      "_dl_find_object",
      "posix_spawn_file_actions_addchdir_np",
    ].map(s => `-Wl,--wrap=${s}`),
    when: c => c.linux && c.abi === "gnu",
    desc: "Wrap glibc 2.18+ symbols (portable down to glibc 2.17)",
  },
  {
    // c-bindings.cpp: __wrap_execve records that an exec of this process is in
    // flight, and __wrap_pthread_create retries the EAGAIN the kernel returns
    // for clone(CLONE_FS) during that window (the --watch reload). Behavioral,
    // not a version pin, so it applies to every Linux libc.
    flag: ["-Wl,--wrap=execve", "-Wl,--wrap=pthread_create"],
    when: c => c.linux,
    desc: "Retry pthread_create EAGAIN caused by an in-flight execve",
  },
  {
    // BunSignalActions.cpp: __wrap_abort puts the crash handler back, so that a
    // failed assertion is reported under a listener for SIGABRT.
    flag: "-Wl,--wrap=abort",
    when: c => (c.linux || c.freebsd) && !c.asan,
    desc: "Report abort() in a compiled program whatever handles SIGABRT",
  },
  {
    flag: ["-static-libstdc++", "-static-libgcc"],
    when: c => c.linux && c.abi === "gnu",
    desc: "Static C++ runtime (don't depend on host libstdc++)",
    toolchain: true,
  },
  {
    flag: ["-lstdc++", "-lgcc"],
    when: c => c.linux && c.abi === "musl",
    desc: "Dynamic C++ runtime on musl (static unavailable)",
    toolchain: true,
  },
  {
    flag: c => [
      `--target=${c.crossTarget!}`,
      `--sysroot=${c.sysroot!}`,
      "--rtlib=compiler-rt",
      "--unwindlib=libunwind",
      "-stdlib=libc++",
      "-static-libstdc++",
      // -l:libunwind.a (driver-emitted) searches -L paths; point at the NDK's
      // own per-arch runtime dir so it resolves regardless of resource-dir layout.
      `-L${join(c.androidNdkRuntimeDir!, c.arm64 ? "aarch64" : "x86_64")}`,
    ],
    when: c => c.linux && c.abi === "android",
    desc: "Android link: target/sysroot + compiler-rt/libunwind + static libc++",
    toolchain: true,
  },
  {
    // Paired with compile-side -fno-unwind-tables above.
    // Gated on release (not LTO): the workspace is `panic = "abort"` and
    // C++ is `-fno-exceptions`/`-fno-unwind-tables`, so nothing unwinds at
    // runtime regardless of LTO. Backtraces walk frame pointers (forced on
    // both sides). Debug builds keep .eh_frame for gdb/libunwind.
    flag: "-Wl,--no-eh-frame-hdr",
    when: c => c.linux && c.abi === "gnu" && c.release,
    desc: "Omit eh_frame header (release; size/RSS opt; see stripFlags for matching -R .eh_frame)",
  },
  {
    flag: "-Wl,--eh-frame-hdr",
    when: c => c.linux && !(c.abi === "gnu" && c.release),
    desc: "Keep eh_frame header (debug/musl/android; needed for DWARF backtraces)",
  },
  {
    flag: c => `--ld-path=${c.ld}`,
    when: c => c.linux,
    desc: "Use lld instead of system ld",
    toolchain: true,
  },
  {
    flag: ["-fno-pic", "-Wl,-no-pie"],
    when: c => c.linux && c.abi !== "android" && !c.hardened,
    desc: "No PIE (we don't need ASLR; simpler codegen)",
    toolchain: true,
  },
  {
    flag: ["-fPIE", "-pie"],
    when: c => c.hardened,
    desc: "Hardened: position-independent executable",
    toolchain: true,
  },
  {
    flag: ["-fPIC", "-pie"],
    when: c => c.abi === "android",
    desc: "Android: bionic loader requires PIE",
    toolchain: true,
  },
  {
    flag: c => [
      "-Wl,--as-needed",
      "-Wl,-z,stack-size=12800000",
      ...(c.hardened ? ["-Wl,-z,now", "-Wl,-z,relro", "-Wl,-z,separate-code"] : ["-Wl,-z,lazy", "-Wl,-z,norelro"]),
      // (no --pack-dyn-relocs=relr: DT_RELR needs glibc ≥ 2.36 to load,
      // and we wrap symbols for portability down to 2.17. With -no-pie
      // there are <500 R_*_RELATIVE entries anyway — not worth the compat
      // break.)
      "-Wl,-z,combreloc",
      // NOTE: --sort-section=name was here historically; lld ignores it
      // for the default `.text` rule. We also deliberately do NOT pass
      // `-z keep-text-section-prefix`: without a PGO profile, LLVM's *static*
      // `.unlikely` heuristic mislabels a lot of error/panic/bring-up code
      // that actually runs on the `bun <file>` startup path; segregating it
      // into `.text.unlikely` made ~84% of that section resident at startup
      // anyway, so the monolithic default `.text` has *better* RSS locality.
      "-Wl,--hash-style=both",
      "-Wl,--build-id=sha1",
    ],
    when: c => c.linux,
    desc: "Linux linker tuning: lazy binding, large stack",
  },
  {
    flag: "-Wl,-O2",
    when: c => (c.linux || c.freebsd) && c.release,
    desc: "Merge the tails of strings (on one thread: a second of a debug link, for 0.3% of its size)",
  },
  {
    flag: "-Wl,-z,pack-relative-relocs",
    when: c => c.relr,
    desc: "Packed relative relocations (DT_RELR): the file then asks for glibc 2.36 or later",
  },
  {
    flag: "-Wl,-z,noexecstack",
    when: c => c.hardened,
    desc: "Hardened: the stack is not executable (lld's default, stated)",
  },
  {
    flag: c => `-Wl,-T,${relocatedScriptPath(c)}`,
    when: groupsRelocatedData,
    desc: "What only ld.so writes gets pages of its own, for the static tier",
  },
  {
    flag: c => `-Wl,-T,${btiScriptPath(c)}`,
    when: usesBranchProtection,
    toolchain: true,
    desc: "Code without BTI gets pages of its own, behind those that bin_entry/bti.rs maps with PROT_BTI",
  },
  {
    flag: ["-Wl,-z,force-bti", "-Wl,-z,bti-report=none"],
    when: usesBranchProtection,
    toolchain: true,
    desc: "The thunk of a call that spans more than 128 MB is an indirect branch: lld adds the BTI that its target may lack",
  },
  {
    flag: "-Wl,--gdb-index",
    when: c => c.linux && c.debugInfo !== "none",
    desc: "Fast gdb loading",
  },
  {
    flag: "-Wl,--strip-debug",
    when: c => (c.linux || c.freebsd) && c.debugInfo === "none",
    desc: "Leave out the debug sections of the Rust crates and the prebuilt libraries too",
  },
  {
    flag: "-Wl,--gc-sections",
    when: c => c.linux && c.release,
    desc: "Garbage-collect unused sections (release only; debug keeps Zig dbHelper symbols)",
  },
  {
    // Always icf=safe in release. The stripped `bun` shares its build-id
    // with `bun-profile`, so disabling ICF on the profile binary "for perf
    // symbolication" would also bloat the shipped binary's .text — and
    // `perf` symbolicates folded functions fine via the linker-map anyway.
    flag: c => `-Wl,--icf=${icfMode(c)}`,
    when: c => c.linux || c.freebsd,
    desc: "Identical-code-folding (safe in release; perf symbolication uses the linker-map)",
  },
  {
    flag: c => `-Wl,-Map=${linkerMapPath(c)}`,
    when: c => (c.linux || c.freebsd) && writesLinkerMap(c),
    desc: "Linker map",
  },
  {
    // When a PGO profile is loaded (`--pgo-use`, e.g. the two-stage
    // build driven by scripts/build-pgo.ts) clang AND rustc emit `.text.hot` /
    // `.text.unlikely` section prefixes from *measured* execution counts.
    // Tell lld to keep those prefixes (it merges them into one `.text` by
    // default) so the hot cold-start working set — clap → CLI dispatch →
    // module loader → js_parser/js_printer bring-up → JSC VM init — lands in
    // one contiguous run of pages instead of being scattered across the ~54 MB
    // `.text` (each hot fn otherwise drags in a 64 KB fault-around window of
    // cold neighbours: ~+1.3 MB resident `.text` vs the PGO+BOLT'd shipped
    // binary).
    // Gated strictly on `pgoUse`: without a real profile this flag is harmful
    // (the static `.unlikely` heuristic is wrong for our startup path — see
    // the linker-tuning block above).
    flag: "-Wl,-z,keep-text-section-prefix",
    when: c => c.linux && c.release && !!c.pgoUse && !c.asan && !c.valgrind,
    desc: "Keep .text.hot/.text.unlikely prefixes from the PGO profile (cluster hot startup .text)",
  },
  {
    // Same goal as keep-text-section-prefix, without needing a PGO profile:
    // <buildDir>/linker.order lists the functions bun actually executes while
    // starting up, and lld sorts their input sections to the front of `.text`.
    // Starting up only touches ~8.5 MB of pages, but they are scattered over a
    // ~50 MB `.text` and the kernel faults in 64 KB around each one, so the
    // binary ends up with ~27 MB resident for `bun -e 'console.log(1)'`.
    // Packing them together cuts that by a third for a same-size binary.
    //
    // The file is a build artifact, never committed: configure seeds an empty one
    // (a no-op for lld) so this flag is unconditional. No build traces its own
    // binary: a CI build inherits the file an earlier build's trace-order step
    // published (ci.ts "Symbol ordering file"), and links once. Symbols lld
    // cannot find are skipped, so a stale file only costs part of the win.
    //
    // A local `bun run build:release` therefore links unordered until you run
    // `bun run orderfile` and build again.
    flag: c => [`-Wl,--symbol-ordering-file=${orderFilePath(c)}`, "-Wl,--no-warn-symbol-ordering"],
    when: c => c.linux && usesOrderFile(c),
    desc: "Sort startup-hot functions to the front of .text (cuts resident binary pages)",
  },

  // ─── Symbols / exports ───
  // These reference files on disk — linkDepends() lists the same paths
  // so a change to one relinks (cmake's LINK_DEPENDS equivalent).
  {
    flag: c => `/DEF:${slash(join(c.cwd, "src/symbols.def"))}`,
    when: c => c.windows,
    desc: "Exported symbol definition (.def format)",
  },
  {
    // The exe exports symbols (the .def above), so lld-link also writes an
    // import library — by default `<output basename>.lib` beside the exe.
    // Nothing consumes it; park it under obj/.
    flag: c => `/IMPLIB:${slash(join(c.buildDir, "obj", `${bunExeName(c)}.import.lib`))}`,
    when: c => c.windows,
    desc: "Write the exe's import library under obj/",
  },
  {
    flag: c => ["-exported_symbols_list", `${c.cwd}/src/symbols.txt`],
    when: c => c.darwin,
    desc: "Exported symbol list",
  },
  {
    flag: replacedOperatorNewSymbols.map(name => `-Wl,-exported_symbol,_${name}`),
    when: c => overridesDarwinAllocator(c),
    desc: "Export operator new/delete so dyld binds libc++.1.dylib to them too",
  },
  {
    // The link exports the names in the version script's `global:` block, and only those. Not `-rdynamic`: that
    // exports everything and leaves the hiding to the script's `local: *`, which lld applies before LTO generates
    // code, so a symbol first made there stayed exported (an emulated thread-local's `__emutls_v.` / `__emutls_t.`
    // pair, on Android).
    flag: c => [
      "-Wl,-Bsymbolic-functions",
      `-Wl,--export-dynamic-symbol-list=${exportListPath(c)}`,
      `-Wl,--version-script=${versionScriptPath(c)}`,
    ],
    when: c => c.linux || c.freebsd,
    desc: "Export list + version script",
  },
  {
    flag: c => `-Wl,--version-script=${libcFunctionsScriptPath(c)}`,
    when: definesLibcFunctions,
    desc: "Export the functions of libc that the executable defines, without a version",
  },
  // ─── FreeBSD ───
  {
    flag: c => [`--target=${c.crossTarget!}`, `--sysroot=${c.sysroot!}`, "-stdlib=libc++"],
    when: c => c.freebsd && c.crossTarget !== undefined,
    desc: "FreeBSD cross-link: target/sysroot + libc++ (FreeBSD base ships libc++)",
    toolchain: true,
  },
  {
    flag: c => `--ld-path=${c.ld}`,
    when: c => c.freebsd,
    desc: "Use lld instead of system ld",
    toolchain: true,
  },
  {
    flag: ["-fno-pic", "-Wl,-no-pie"],
    when: c => c.freebsd,
    desc: "FreeBSD 13+ clang defaults to PIE; opt out (matches Linux, avoids -fPIC rebuild of WebKit/deps)",
    toolchain: true,
  },
  {
    flag: [
      "-Wl,--as-needed",
      "-Wl,-z,stack-size=12800000",
      "-Wl,-z,lazy",
      "-Wl,-z,norelro",
      "-Wl,--gdb-index",
      "-Wl,-z,combreloc",
      "-Wl,--hash-style=both",
      "-Wl,--build-id=sha1",
    ],
    when: c => c.freebsd,
    desc: "FreeBSD linker tuning (same as Linux ELF; here -z stack-size also sizes the main thread's stack)",
  },
  {
    // An uncompressed bun-profile is ~2x larger and every `--compile` test
    // copies it, so leaving it uncompressed times CI out.
    flag: "-Wl,--compress-debug-sections=zlib",
    when: c => (c.linux || c.freebsd) && c.debugInfo !== "none",
    desc: "Compress ELF debug sections",
  },
  {
    flag: "-Wl,--gc-sections",
    when: c => c.freebsd && c.release,
    desc: "Garbage-collect unused sections",
  },
];

/**
 * Release Rust reaches the link as ThinLTO bitcode (rust.ts) and the linker optimises it: together with the C/C++
 * where `lto` is on, by itself where it is off. ASan builds and `--rust-lto=off` link machine code.
 */
export function rustLtoInLink(c: Config): boolean {
  return c.release && !c.asan && c.rustLto;
}

/** The static ICU of a local WebKit (deps/webkit.ts). */
export function linuxIcuRoot(c: Config): string | undefined {
  return c.linux && c.abi !== "android" ? process.env.BUN_ICU_ROOT || undefined : undefined;
}

/** The system's ICU can have any version, so bun links its code too, in place of src/icu. */
export function usesIcuOfLinuxSystem(c: Config): boolean {
  return c.linux && c.abi !== "android" && c.webkit === "local" && linuxIcuRoot(c) === undefined;
}

/** The link optimises bitcode: the C/C++'s (`lto`), the Rust crates', or both. */
function linkRunsLto(c: Config): boolean {
  return c.lto || rustLtoInLink(c);
}

/**
 * The level of the link's LTO, for the IR pipeline and for code generation. 2 is also lld's default; it is stated so
 * that no link depends on the default. 3 on the macOS arm64 cross link, where it makes LTO codegen match the -O3
 * compile side for +0.3 MB; on x64 the same costs +3.1 MB (the higher inline threshold is much more expensive in
 * x86-64's variable-length encoding).
 */
function ltoLevel(c: Config): 2 | 3 {
  return c.darwin && c.arm64 && c.lto && c.release ? 3 : 2;
}

/**
 * Identical-code folding. `safe` folds only functions whose address is never taken, which it reads from the
 * address-significance table the release objects carry (`-faddrsig`, `-Cllvm-args=-addrsig` for Rust): the crates are
 * one ThinLTO module each, so the copies of a function several of them instantiate are merged only here. Off outside
 * release and under ASan and valgrind, where every function should stay what the source says.
 */
function icfMode(c: Config): "safe" | "none" {
  return c.release && !c.asan && !c.valgrind ? "safe" : "none";
}

/** The link's LTO covers the Rust crates and nothing else: the C/C++ is compiled without LTO. */
function linkLtoIsRustOnly(c: Config): boolean {
  return rustLtoInLink(c) && !c.lto;
}

/**
 * Whether this target links with a symbol ordering file (lld
 * `--symbol-ordering-file` on linux, `-order_file` on darwin, which both Apple
 * ld and ld64.lld take, lld-link `/order` on windows). Only where the startup
 * win is worth having: release builds, not under a sanitizer — the tracer
 * swaps `.text` out for a private copy, and nobody measures startup RSS on an
 * ASAN build anyway.
 *
 * This says where the order file is CONSUMED, not where it is produced. Every
 * build inherits an earlier build's file; the trace-order step in
 * .buildkite/ci.ts produces that file on the target's test fleet, after the
 * build. On windows the tracer is a debugger
 * (scripts/orderfile/functrace-windows.c), so it needs no preload mechanism,
 * and it plants INT3 or BRK depending on which architecture it is built for.
 *
 * linux gnu only: musl links statically, so LD_PRELOAD cannot load the tracer,
 * and no musl test host exists to trace on either. android has no order-file
 * linker support. Neither can produce or consume one.
 *
 * darwin arm64 only: the BRK-based tracer is arm64-only, so x64 has nothing to
 * inherit and linking with an always-empty order file just adds noise.
 */
export function usesOrderFile(
  cfg: Pick<Config, "linux" | "darwin" | "windows" | "abi" | "arm64" | "release" | "asan" | "valgrind">,
): boolean {
  if (!cfg.release || cfg.asan || cfg.valgrind) return false;
  if (cfg.linux) return cfg.abi === "gnu";
  if (cfg.darwin) return cfg.arm64;
  return cfg.windows;
}

/** The order file lives in the build directory — it is generated, never committed. */
export function orderFilePath(cfg: Pick<Config, "buildDir">): string {
  return join(cfg.buildDir, "linker.order");
}

/**
 * Whether the link writes its map(s); mirrors the map flags above (linux and
 * freebsd: the `-Map` entry, darwin: `-dead_strip`, windows: `/lldmap` + `/map`).
 * `linkerMapOutputs()` names them: bun.ts declares those as the link's
 * outputs, and ci.ts ships them in the profile zip — on windows the trace-order
 * step cannot work without them (see the `/lldmap` entry).
 */
export function writesLinkerMap(
  cfg: Pick<Config, "linux" | "darwin" | "windows" | "freebsd" | "release" | "asan" | "valgrind" | "linkerMap">,
): boolean {
  if (!cfg.release || !cfg.linkerMap) return false;
  if (cfg.linux || cfg.freebsd) return !cfg.asan && !cfg.valgrind;
  return cfg.darwin || cfg.windows;
}

/** `<buildDir>/bun-profile.linker-map`: the linker's own map — lld's `-Map`, ld64's `-map`, lld-link's `/lldmap`. */
export function linkerMapPath(cfg: Config): string {
  return join(cfg.buildDir, `${bunExeName(cfg)}.linker-map`);
}

/**
 * `<buildDir>/bun-profile.map`: lld-link's MSVC-style `/map`, every symbol by
 * address. Windows only; the same name scripts/orderfile/windows-symbols.ts
 * derives from the binary's.
 */
export function symbolMapPath(cfg: Config): string {
  return join(cfg.buildDir, `${bunExeName(cfg)}.map`);
}

/** The map files the link writes (see writesLinkerMap), or none. */
export function linkerMapOutputs(cfg: Config): string[] {
  if (!writesLinkerMap(cfg)) return [];
  return cfg.windows ? [linkerMapPath(cfg), symbolMapPath(cfg)] : [linkerMapPath(cfg)];
}

/**
 * The ld version script of an ELF link: the names it exports (the `global:` block), their version node, and that
 * everything else is local. FreeBSD's adds `environ` and `__progname`, which lld would reject as undefined on Linux.
 */
export function versionScriptPath(cfg: Pick<Config, "cwd" | "freebsd">): string {
  return join(cfg.cwd, "src", cfg.freebsd ? "linker-freebsd.lds" : "linker.lds");
}

/** Whether BunSignalActions.cpp defines functions of libc: on glibc and musl. A sanitizer's run time defines them itself. */
export function definesLibcFunctions(cfg: Pick<Config, "linux" | "abi" | "asan">): boolean {
  return cfg.linux && cfg.abi !== "android" && !cfg.asan;
}

/** A second, anonymous version script: the names in it are exported without a version. */
export function libcFunctionsScriptPath(cfg: Pick<Config, "cwd">): string {
  return join(cfg.cwd, "src", "libc-functions.lds");
}

/** pac-ret and BTI: in C, C++, Rust and WebKit, or in none. */
export function usesBranchProtection(cfg: Pick<Config, "hardened" | "hardenedMalloc" | "arm64">): boolean {
  return cfg.hardened && cfg.hardenedMalloc && cfg.arm64;
}

export function btiScriptPath(cfg: Pick<Config, "cwd">): string {
  return join(cfg.cwd, "src", "bti.lds");
}

/** Wherever there may be a static tier. */
export function groupsRelocatedData(cfg: Pick<Config, "linux" | "abi" | "hardened">): boolean {
  return cfg.linux && cfg.abi === "gnu" && !cfg.hardened;
}

export function relocatedScriptPath(cfg: Pick<Config, "cwd">): string {
  return join(cfg.cwd, "src", "relocated.lds");
}

/** The version scripts of an ELF link. */
export function versionScriptPaths(cfg: Config): string[] {
  return definesLibcFunctions(cfg) ? [versionScriptPath(cfg), libcFunctionsScriptPath(cfg)] : [versionScriptPath(cfg)];
}

/** `<buildDir>/exports.list`: the version scripts' `global:` blocks as lld's export list; configure writes it (bun.ts). */
export function exportListPath(cfg: Pick<Config, "buildDir">): string {
  return join(cfg.buildDir, "exports.list");
}

/**
 * Files the linker reads via flags above. Return as implicit inputs, to
 * relink when exported symbols / version script change.
 * CMake tracks these via set_target_properties LINK_DEPENDS.
 *
 * The release symbol ordering file is one of them on every target that uses
 * it: listing it here is what makes regenerating (or inheriting) it relink, and
 * only relink.
 */
export function linkDepends(cfg: Config): string[] {
  const depends = cfg.windows
    ? [join(cfg.cwd, "src/symbols.def")]
    : cfg.darwin
      ? [join(cfg.cwd, "src/symbols.txt")]
      : [exportListPath(cfg), ...versionScriptPaths(cfg)];
  if (usesOrderFile(cfg)) depends.push(orderFilePath(cfg));
  return depends;
}

// ═══════════════════════════════════════════════════════════════════════════
// STRIP FLAGS
//   For the post-link strip step (release only).
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Strip step only runs for plain release builds (bun-profile → bun).
 * Not for debug/asan/valgrind/assertions variants — those keep symbols.
 *
 * Always: --strip-all --strip-debug --discard-all.
 * Platform extras remove unwind/exception sections we compile without
 * (no -fexceptions, lolhtml built with panic=abort).
 *
 * Linux section removal: CMake notes llvm-strip doesn't fully delete
 * these (leaves [LOAD #2 [R]]), GNU strip does. If size matters and
 * llvm-strip's output is larger, swap to /usr/bin/strip for this step.
 */
export const stripFlags: Flag[] = [
  {
    // Core strip: symbols + debug info + local symbols.
    flag: ["--strip-all", "--strip-debug", "--discard-all"],
    desc: "Remove symbols, debug info, local symbols",
  },
  {
    flag: [
      "--remove-section=__TEXT,__eh_frame",
      "--remove-section=__TEXT,__unwind_info",
      "--remove-section=__TEXT,__gcc_except_tab",
    ],
    when: c => c.darwin,
    desc: "Remove unwind/exception sections (we compile with -fno-exceptions; these come from lolhtml etc., built with panic=abort)",
  },
  {
    // musl: no eh_frame handling differences, but CMake gates on NOT musl so we do too.
    //
    // Gated on release to match -Wl,--no-eh-frame-hdr in linkerFlags above
    // (both fire on `c.linux && c.abi === "gnu" && c.release`). GNU strip
    // does not rewrite the program header table, so the PT_GNU_EH_FRAME
    // phdr must already be absent at link time — which the matching
    // --no-eh-frame-hdr above guarantees. Nothing unwinds at runtime
    // (`panic = "abort"`, `-fno-exceptions`); release backtraces use frame
    // pointers. Saves ~962 KB of R-segment (.eh_frame 806 KB +
    // .eh_frame_hdr 142 KB + .gcc_except_table 13 KB) that otherwise gets
    // dragged into RSS via 64 KB fault-around on adjacent .rodata reads.
    flag: ["-R", ".eh_frame", "-R", ".eh_frame_hdr", "-R", ".gcc_except_table"],
    when: c => c.linux && c.abi === "gnu" && c.release,
    desc: "Remove unwind sections (GNU strip required — llvm-strip leaves [LOAD #2 [R]])",
  },
];

// ═══════════════════════════════════════════════════════════════════════════
// INCLUDE DIRECTORIES
//   Bun's own source tree + build-time generated code.
//   Dependency includes (WebKit, boringssl, ...) come from resolveDep().
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Bun's source-tree include paths. These are the -I dirs for bun's own code
 * (not vendored deps — those come from each dep's `Provides.includes`).
 */
export function bunIncludes(cfg: Config): string[] {
  const { cwd, codegenDir, vendorDir } = cfg;
  const includes: string[] = [
    // Release builds shadow <iostream> with a #error shim. A single <iostream>
    // include anywhere (our headers, bun-uws, or a WebKit header pulled into a
    // Bun TU) drags libstdc++'s globals_io.o into the link and runs
    // std::ios_base::Init + the full locale facet set before main. Debug builds
    // keep the real header available for ad-hoc printf-debugging.
    ...(cfg.release ? [join(cwd, "src/banned-includes")] : []),
    join(cwd, "packages"),
    join(cwd, "packages/bun-usockets"),
    join(cwd, "packages/bun-usockets/src"),
    join(cwd, "src/jsc/bindings"),
    join(cwd, "src/jsc/bindings/webcore"),
    join(cwd, "src/jsc/bindings/webcrypto"),
    join(cwd, "src/jsc/bindings/node/crypto"),
    join(cwd, "src/jsc/bindings/node/http"),
    join(cwd, "src/jsc/bindings/sqlite"),
    join(cwd, "src/jsc/bindings/v8"),
    join(cwd, "src/jsc/modules"),
    join(cwd, "src/js/builtins"),
    join(cwd, "src/malloc/include"),
    join(cwd, "src/runtime/napi"),
    join(cwd, "src/uws_sys"),
    // The uv_* ABI that native addons are compiled against.
    join(cwd, "src/jsc/bindings/libuv"),
    codegenDir,
    vendorDir,
    // NODEJS_HEADERS_PATH comes from the nodejs dep; added separately
  ];

  return includes;
}

// ═══════════════════════════════════════════════════════════════════════════
// PER-FILE OVERRIDES
//   Exceptional files that need different flags than the global set.
// ═══════════════════════════════════════════════════════════════════════════

export interface FileOverride {
  /** Source path relative to cfg.cwd. */
  file: string;
  /** Extra flags appended after the global set. */
  extraFlags: FlagValue;
  when?: (cfg: Config) => boolean;
  desc: string;
}

export const fileOverrides: FileOverride[] = [
  {
    file: "src/jsc/bindings/workaround-missing-symbols.cpp",
    // -fwhole-program-vtables requires -flto; disabling one requires
    // disabling the other or clang errors.
    extraFlags: ["-fno-lto", "-fno-whole-program-vtables"],
    when: c => c.linux && c.lto && c.abi === "gnu",
    desc: "Disable LTO: LLD (first seen with 21; not re-checked on 23) emits glibc versioned symbols (exp@GLIBC_2.17) into .lto_discard which fails to parse '@'",
  },
  {
    file: "src/jsc/bindings/BunStaticTier.cpp",
    // The register still has the caller's frame, so a walk from a signal only misses the caller itself.
    extraFlags: ["-momit-leaf-frame-pointer", "-mreserve-frame-pointer-reg"],
    when: c => c.linux && c.release && !c.asan,
    desc: "Generated code calls its small functions all the time, and those that only jump on need no frame.",
  },
  {
    file: "packages/bun-usockets/src/crypto/openssl.cpp",
    extraFlags: keepTrimmedFunctions,
    when: c => c.trimmable && c.lto,
    desc: "Defines the C functions that trimming cuts to remove TLS",
  },
  {
    file: "src/jsc/bindings/highway_brotli.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc: "Same as highway_json.cpp below: the kernels run for every byte that Brotli compresses.",
  },
  {
    file: "src/jsc/bindings/highway_brotli.cpp",
    // For -mcpu=apple-m1, clang lists `ccidx` on each function, and rustc does not. For all C++ at once, it would be
    // -Wl,-mllvm,-mattr=+ccidx in the link, which makes the executable 2 MB larger.
    extraFlags: ["-Xclang", "-target-feature", "-Xclang", "-ccidx"],
    when: c => c.darwin && c.arm64 && c.lto && rustLtoInLink(c),
    desc: "LTO inlines a function only into one that has all of its CPU features, and these are called from Rust loops.",
  },
  {
    file: "src/jsc/bindings/highway_brotli.cpp",
    extraFlags: ["-fstack-clash-protection"],
    when: c => c.x64 && (c.linux || c.freebsd),
    desc: "A frame of several pages gets probed, like those of the Rust code that calls it.",
  },
  {
    file: "src/jsc/bindings/highway_brotli_quick.cpp",
    extraFlags: ["-O2"],
    desc: "Same as highway_json.cpp below in debug builds. Otherwise as fast as -O3, and smaller.",
  },
  {
    file: "src/jsc/bindings/highway_brotli_quick.cpp",
    extraFlags: ["-fsanitize=safe-stack"],
    when: usesSafeStack,
    desc: "It has arrays on the stack that depend on the input, and never calls back into JavaScript.",
  },
  {
    file: "src/jsc/bindings/highway_brotli_quick.cpp",
    extraFlags: ["-fstack-clash-protection"],
    when: c => c.x64 && (c.linux || c.freebsd),
    desc: "A frame of several pages gets probed, like those of the Rust code that calls it.",
  },
  {
    file: "src/jsc/bindings/highway_byte_set.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc: "Same as highway_json.cpp below: the kernel runs over every line of an HTTP response head.",
  },
  {
    file: "src/jsc/bindings/highway_checksums.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc: "Same as highway_json.cpp below: the kernels run over every byte of what is in a gzip or zlib stream.",
  },
  {
    file: "src/jsc/bindings/highway_inflate.cpp",
    extraFlags: ["-fno-lto", "-fno-whole-program-vtables", "-mbranches-within-32B-boundaries"],
    when: c => c.x64 && !c.windows,
    desc: "Skylake to Cascade Lake decode a jump across 32 bytes each time anew (JCC erratum): 3-10%. LTO would drop the option.",
  },
  {
    file: "src/jsc/bindings/highway_jpeg.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc: "Same as highway_json.cpp below: the kernels run over every sample of a JPEG image.",
  },
  {
    file: "src/jsc/bindings/highway_png.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc: "Same as highway_json.cpp below: the kernels run over every byte of a PNG image.",
  },
  {
    file: "src/jsc/bindings/highway_webp_decoder.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc: "Same as highway_json.cpp below: the kernels run over every pixel of a WebP image.",
  },
  {
    file: "src/jsc/bindings/highway_webp_encoder.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc: "Same as highway_json.cpp below: the kernels run over every pixel of a WebP image.",
  },
  {
    file: "src/jsc/bindings/highway_deflate.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc: "Same as highway_json.cpp below: the kernels run over every byte that is deflated.",
  },
  {
    file: "src/jsc/bindings/highway_deflate.cpp",
    extraFlags: ["-fsanitize=safe-stack"],
    when: usesSafeStack,
    desc: "Same as highway_zstd.cpp.",
  },
  {
    file: "src/jsc/bindings/highway_deflate.cpp",
    extraFlags: ["-fstack-clash-protection"],
    when: c => c.x64 && (c.linux || c.freebsd),
    desc: "Same as highway_zstd.cpp.",
  },
  {
    file: "src/jsc/bindings/highway_deflate.cpp",
    extraFlags: ["-fno-lto", "-fno-whole-program-vtables", "-mbranches-within-32B-boundaries"],
    when: c => c.x64 && !c.windows,
    desc: "Same as highway_inflate.cpp: 1-4%.",
  },
  {
    file: "src/jsc/bindings/highway_zlib.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc: "Same as highway_json.cpp below: the kernels run in the loops of a DEFLATE stream.",
  },
  {
    file: "src/jsc/bindings/highway_xml.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc: "Same as highway_json.cpp below: the XML structural-index kernel must be optimized even in debug builds.",
  },
  {
    file: "src/jsc/bindings/highway_zstd_stages.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc: "Same as highway_json.cpp below: the kernels run over every byte that the lower levels of zstd compress.",
  },
  {
    file: "src/jsc/bindings/highway_zstd_stages.cpp",
    extraFlags: ["-fsanitize=safe-stack"],
    when: usesSafeStack,
    desc: "Same as highway_zstd.cpp.",
  },
  {
    file: "src/jsc/bindings/highway_zstd_stages.cpp",
    extraFlags: ["-fstack-clash-protection"],
    when: c => c.x64 && (c.linux || c.freebsd),
    desc: "A frame of several pages gets probed, like those of the Rust code that calls it.",
  },
  {
    file: "src/jsc/bindings/highway_zstd.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc: "Same as highway_json.cpp below: the kernels run over every literal that zstd compresses.",
  },
  {
    file: "src/jsc/bindings/highway_zstd.cpp",
    extraFlags: ["-fsanitize=safe-stack"],
    when: usesSafeStack,
    desc: "It sorts input into arrays on the stack, and never calls back into JavaScript.",
  },
  {
    file: "src/jsc/bindings/highway_zstd.cpp",
    extraFlags: ["-fstack-clash-protection"],
    when: c => c.x64 && (c.linux || c.freebsd),
    desc: "A frame of several pages gets probed, like those of the Rust code that calls it.",
  },
  {
    file: "src/jsc/bindings/highway_zstd_ladder.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc: "Same as highway_json.cpp below: the kernels run over every byte that the higher levels of zstd compress.",
  },
  {
    file: "src/jsc/bindings/highway_zstd_ladder.cpp",
    extraFlags: ["-fsanitize=safe-stack"],
    when: usesSafeStack,
    desc: "Same as highway_zstd.cpp.",
  },
  {
    file: "src/jsc/bindings/highway_zstd_ladder.cpp",
    extraFlags: ["-fstack-clash-protection"],
    when: c => c.x64 && (c.linux || c.freebsd),
    desc: "Same as highway_zstd.cpp.",
  },
  ...["brotli_quick", "deflate", "inflate", "zstd", "zstd_ladder", "zstd_stages"].map(name => ({
    file: `src/jsc/bindings/highway_${name}.cpp`,
    extraFlags: ["-fwrapv-pointer"],
    desc: "Positions are counted from addresses in front of or behind the buffers.",
  })),
  {
    file: "src/jsc/bindings/highway_brotli_quick.cpp",
    extraFlags: ["-fwrapv"],
    desc: "Estimates of costs may overflow if another thread changes the input.",
  },
  {
    file: "src/jsc/bindings/highway_zstd_ladder.cpp",
    extraFlags: ["-fwrapv"],
    desc: "Nothing limits sums of prices if the counts are odd.",
  },
  {
    file: "src/jsc/bindings/highway_inflate.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc: "Same as highway_json.cpp below: the kernels run over every byte that is inflated.",
  },
  {
    file: "src/jsc/bindings/highway_inflate.cpp",
    extraFlags: ["-fsanitize=safe-stack"],
    when: usesSafeStack,
    desc: "Same as highway_zstd.cpp.",
  },
  {
    file: "src/jsc/bindings/highway_inflate.cpp",
    extraFlags: ["-fstack-clash-protection"],
    when: c => c.x64 && (c.linux || c.freebsd),
    desc: "Same as highway_zstd.cpp.",
  },
  {
    file: "src/jsc/bindings/highway_json.cpp",
    extraFlags: ["-O2"],
    when: c => c.debug,
    desc:
      "Always optimize the JSON structural-index kernel (debug builds use -O0 globally). At -O0 every " +
      "highway op is an outlined call taking 64-byte vectors by value through the stack, and clang's " +
      "unoptimized codegen for that pattern raises #GP on an aligned zmm stack store under the debug " +
      "sanitizer set; it would also make every JSON parse in debug builds pathologically slow. " +
      "Covered by test/js/bun/jsonc/jsonc.test.ts and `scripts/bench-json-rust.sh --test`.",
  },
];

// ═══════════════════════════════════════════════════════════════════════════
// COMPUTED OUTPUT
// ═══════════════════════════════════════════════════════════════════════════

export interface ComputedFlags {
  /** C compiler flags (clang -c for .c files). */
  cflags: string[];
  /** C++ compiler flags (clang++ -c for .cpp files). */
  cxxflags: string[];
  /** Preprocessor defines, without -D prefix. */
  defines: string[];
  /** Linker flags for the final bun link. */
  ldflags: string[];
  /** Strip flags for post-link. */
  stripflags: string[];
}

/**
 * Resolve a FlagValue to its final string form(s) for a given config.
 */
function resolveFlagValue(v: FlagValue, cfg: Config): string[] {
  const resolved = typeof v === "function" ? v(cfg) : v;
  return Array.isArray(resolved) ? resolved : [resolved];
}

/**
 * Evaluate a Flag table and push into c/cxx output arrays.
 */
function evalTable(table: Flag[], cfg: Config, c: string[], cxx: string[]): void {
  for (const f of table) {
    if (f.when && !f.when(cfg)) continue;
    const flags = resolveFlagValue(f.flag, cfg);
    if (f.lang === "c") {
      c.push(...flags);
    } else if (f.lang === "cxx") {
      cxx.push(...flags);
    } else {
      c.push(...flags);
      cxx.push(...flags);
    }
  }
}

/**
 * Evaluate all flag predicates for bun's own source files.
 * Combines global flags + bun-only flags.
 */
export function computeFlags(cfg: Config): ComputedFlags {
  const cflags: string[] = [];
  const cxxflags: string[] = [];
  const defs: string[] = [];
  const ldflags: string[] = [];
  const stripflags: string[] = [];

  // Compile: global first, then bun-only
  evalTable(globalFlags, cfg, cflags, cxxflags);
  evalTable(bunOnlyFlags, cfg, cflags, cxxflags);

  // Defines, linker, strip
  for (const f of defines) {
    if (f.when && !f.when(cfg)) continue;
    defs.push(...resolveFlagValue(f.flag, cfg));
  }
  for (const f of linkerFlags) {
    if (f.when && !f.when(cfg)) continue;
    ldflags.push(...resolveFlagValue(f.flag, cfg));
  }
  for (const f of stripFlags) {
    if (f.when && !f.when(cfg)) continue;
    stripflags.push(...resolveFlagValue(f.flag, cfg));
  }

  return { cflags, cxxflags, defines: defs, ldflags, stripflags };
}

/**
 * Flags every vendored dependency is compiled with.
 * This is ONLY the global table — no -Werror, no bun-specific defines, no UBSan.
 */
export function computeDepFlags(cfg: Config): { cflags: string[]; cxxflags: string[] } {
  const cflags: string[] = [];
  const cxxflags: string[] = [];
  evalTable(globalFlags, cfg, cflags, cxxflags);
  return { cflags, cxxflags };
}

/**
 * The link flags of an executable for the target that is not bun (JSC's LLInt
 * extractors, the jsc shell): the `toolchain` entries of linkerFlags, plus
 * dropping unreferenced sections. Bun's own link policy (symbol lists, ICF,
 * stack size, wraps) is left out.
 */
export function computeTargetLinkFlags(cfg: Config): string[] {
  const out: string[] = [];
  for (const f of linkerFlags) {
    if (!f.toolchain || (f.when && !f.when(cfg))) continue;
    out.push(...resolveFlagValue(f.flag, cfg));
  }
  if (!cfg.windows) out.push(cfg.darwin ? "-Wl,-dead_strip" : "-Wl,--gc-sections");
  return out;
}

export function computeHardeningFlags(cfg: Config): string[] {
  if (!cfg.hardened) return [];
  return hardeningFlags.filter(flag => (cfg.release && !cfg.asan) || !flag.startsWith("-D_FORTIFY_SOURCE"));
}

/** Just the -march/-mcpu/-mtune flags: rust.ts translates them into rustc's -Ctarget-cpu so Rust code targets the same CPU as the C++. */
export function computeCpuTargetFlags(cfg: Config): string[] {
  const out: string[] = [];
  for (const f of cpuTargetFlags) {
    if (f.when && !f.when(cfg)) continue;
    out.push(...resolveFlagValue(f.flag, cfg));
  }
  return out;
}

/**
 * Per-file extra flags lookup. Call after computeFlags() when compiling a
 * specific source. Returns extra flags to append (may be empty).
 */
export function extraFlagsFor(cfg: Config, srcRelPath: string): string[] {
  const key = srcRelPath.replaceAll("\\", "/");
  return fileOverrides
    .filter(o => o.file === key && (!o.when || o.when(cfg)))
    .flatMap(o => resolveFlagValue(o.extraFlags, cfg));
}
