/**
 * What a linked bun executable must look like from the outside, per target:
 * the invariants `verify-binary.ts` checks as a validation of the link edge.
 * Everything here is derived from `Config` at configure time and serialized
 * into `<exe>.verify.json`; the checker itself never imports the build system.
 *
 * BEFORE EXTENDING A LIST HERE: these are not build settings, they are the
 * shipped binary's contract with the machines it runs on and the addons that
 * load into it. The check failing is the point at which a change that would
 * otherwise ship unnoticed — a new shared-library dependency, a higher
 * minimum glibc, a symbol leaking into the export table, a static initializer,
 * a lost mitigation — gets decided on purpose. The usual right answer is to
 * change the code (link statically, fix the declaration, make the global
 * lazy), not the expectation. Extend a list only in the same change that
 * deliberately takes on the new requirement, and say so in the commit.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { linksWithLld, type Config } from "./config.ts";
import {
  overridesDarwinAllocator,
  replacedLibcAllocationSymbols,
  replacedOperatorNewSymbols,
} from "./deps/mimalloc.ts";
import { definesLibcFunctions, libcFunctionsScriptPath, rustLtoInLink, versionScriptPath } from "./flags.ts";

export type BinaryFormat = "elf" | "macho" | "pe";

export interface BinaryExpectations {
  format: BinaryFormat;
  /**
   * Exported (dynamic) symbols: every export must equal one of `exact`, match
   * one of `patterns` (`*` wildcards) by its raw name, or one of
   * `demangledPatterns` by its demangled name (a version script's
   * `extern "C++"` block). Nothing may leak past the export lists in src/
   * (linker.lds / symbols.txt / symbols.def) — on Windows a stray
   * `__declspec(dllexport)` does exactly that.
   */
  exports: {
    /** Read at check time (they are link inputs, so an edit relinks and re-checks without a reconfigure). */
    versionScript?: string;
    symbolList?: string;
    /** On top of what the files list. */
    exact: string[];
    patterns: string[];
    /** Mach-O: what may not be exported, whatever the files list. */
    forbidden?: string[];
  };
  /**
   * The dynamic libraries the executable loads (ELF DT_NEEDED, Mach-O
   * LC_LOAD_DYLIB install names, PE import + delay-import DLL names, compared
   * case-insensitively on PE). Exact when the build targets a pinned runtime
   * (a sysroot, the macOS SDK, the Windows SDK); a local Linux build against
   * the host's libc may only load a subset (newer glibc folds libdl/libpthread
   * into libc.so.6).
   *
   * Every entry is something the OS must provide, at that soname, or bun does
   * not start. Sonames move between OS major versions (bun 1.4.0 acquired
   * libutil.so.9 for one openpty() call and stopped launching on FreeBSD 15,
   * oven-sh/bun#40530); the set is deliberately the libc/libSystem minimum.
   * New code that wants another system library links it statically.
   */
  neededLibs: {
    names: string[];
    exact: boolean;
    /**
     * Patterns (`*` wildcards) for libraries that may appear beyond `names`
     * without being a violation: the sanitizer runtimes an ASAN build links,
     * which are a property of that build flavour, not of bun.
     */
    allowed?: string[];
  };
  /**
   * ELF symbol versioning ceilings: for each version-namespace prefix the
   * highest version any import may require (`GLIBC: "2.17"`). A prefix not
   * listed here may not appear at all. Undefined = not checked (a local build
   * against the host libc inherits whatever that libc's headers select).
   *
   * This *is* bun's minimum supported OS release on that platform: GLIBC_2.17
   * = RHEL/CentOS 7, Amazon Linux 2, Debian 8 era. One import of a newer
   * versioned symbol and the loader on those systems refuses the whole binary
   * ("version `GLIBC_2.xx' not found"). Raising it is a release-notes-level
   * decision; an accidental one is fixed with a local fallback or by binding
   * the older symbol version, not here.
   */
  maxSymbolVersions?: Record<string, string>;
  /**
   * Version nodes without a number that the binary may require, exact names.
   * Bionic tags its symbols by the API level that introduced them (LIBC,
   * LIBC_N, LIBC_O, LIBC_P, …), so on Android this list is the API floor the
   * way maxSymbolVersions is glibc's; on glibc any un-numbered node
   * (GLIBC_ABI_DT_RELR = a 2.36+ loader, GLIBC_PRIVATE) is a violation.
   * Judged only where maxSymbolVersions is.
   */
  versionNames?: string[];
  /** Mach-O `minos`, PE subsystem version ("6.0"); exact. */
  minOSVersion?: string;
  /** Undefined dynamic symbols that must not appear (`*` wildcards). */
  forbiddenImports: string[];
  requiredImports?: string[];
  /** Mach-O: the only C++ functions that may be imported, as the Itanium ABI mangles them (`*` wildcards). Undefined = not checked. */
  cxxImports?: string[];
  /**
   * The exact set of imported symbols, for a program small enough that every import is a decision (the Windows
   * `.bin/` shim). Undefined = only `forbiddenImports` is checked.
   */
  importedSymbols?: string[];
  /** The file may not be larger than this many bytes. */
  maxFileSize?: number;
  /**
   * Allowed static initializers (`*` wildcards over the symbol each
   * .init_array / __init_offsets entry points at). Ours is a codebase with
   * none of its own; the runtime's (mimalloc, libstdc++'s locale tables,
   * crt) are listed. Undefined = not checkable on this format (PE).
   *
   * Not a list to grow: an initializer from bun/JSC/WTF code is a bug
   * (startup cost on every invocation, init-order hazards). Make the global
   * lazy instead — function-local static, LazyNeverDestroyed, constinit.
   */
  staticInitializers?: string[];
  /**
   * Symbols that the executable's own symbol table may not define (`*`
   * wildcards over mangled names): code that is there for tests and debugging
   * and has to stay out of what ships. Undefined = not checkable on this
   * format (PE: the names are in the PDB), or the flavour may have them.
   *
   * A match means that something reachable calls it: find the caller. In the
   * engine it belongs under `#if ASSERT_ENABLED`, in Rust behind the feature.
   * It also has what LTO has to inline: see `inlinedSymbols()`.
   */
  forbiddenSymbols?: string[];
  elf?: {
    type: "EXEC" | "DYN";
    /** PT_GNU_STACK must be RW, never RWE. */
    execStack: false;
    /** No PT_LOAD segment both writable and executable. */
    rwxLoad: false;
    relro: boolean;
    bindNow: boolean;
    /** A PT_TLS segment. Absent on Android: bun targets API 28, bionic has ELF TLS from 29, so every thread-local is emulated. */
    tlsSegment: boolean;
  };
  pe?: {
    /** Exact set of IMAGE_DLL_CHARACTERISTICS_* names. */
    dllCharacteristics: string[];
    subsystem: string;
  };
  macho?: {
    /** MH_* flags that must be present. */
    flags: string[];
    /** Segment name → maxprot, for the segments that must not gain W or X. */
    segmentMaxProt: Record<string, string>;
  };
  /**
   * The profile executable keeps a symbol table and debug sections (ELF; on
   * Mach-O debug info lives in the dSYM, on PE in the PDB). `compressed`:
   * the DWARF sections carry SHF_COMPRESSED (flags.ts
   * --compress-debug-sections).
   */
  debugInfo?: { symtab: boolean; debugSections: boolean; compressed: boolean };
}

/**
 * `global:` patterns of an ld version script (the part before `local:`):
 * plain ones match mangled names, those inside `extern "C++" { … }` match
 * demangled names — returned as `patterns` / `demangledPatterns`.
 */
export function versionScriptGlobals(path: string): { patterns: string[]; demangledPatterns: string[] } {
  const text = readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/#.*$/gm, "");
  const globals = text.split(/\blocal\s*:/)[0]!.split(/\bglobal\s*:/)[1] ?? "";
  const patterns: string[] = [];
  const demangledPatterns: string[] = [];
  let inCxx = false;
  for (const raw of globals.split(/[;\n]/)) {
    const s = raw.trim();
    if (s.length === 0) continue;
    if (s.startsWith('extern "C++"')) {
      inCxx = true;
      continue;
    }
    if (s === "}" || s === "};") {
      inCxx = false;
      continue;
    }
    if (s.includes("{") || s.includes("}")) continue;
    (inCxx ? demangledPatterns : patterns).push(s);
  }
  return { patterns, demangledPatterns };
}

/** The `global:` blocks of version scripts in the form lld's `--export-dynamic-symbol-list` reads. */
export function exportList(versionScripts: string[]): string {
  const globals = versionScripts.map(versionScriptGlobals);
  const patterns = globals.flatMap(g => g.patterns);
  const demangledPatterns = globals.flatMap(g => g.demangledPatterns);
  const lines = patterns.map(p => `  ${p};`);
  if (demangledPatterns.length > 0) lines.push('  extern "C++" {', ...demangledPatterns.map(p => `    ${p};`), "  };");
  return `{\n${lines.join("\n")}\n};\n`;
}

/** One symbol per line, `#`/`;` comments and blank lines skipped (symbols.txt, symbols.def bodies). */
export function symbolList(path: string): string[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .map(l => l.trim())
    .filter(
      l => l.length > 0 && !l.startsWith("#") && !l.startsWith(";") && l !== "EXPORTS" && !l.startsWith("LIBRARY"),
    );
}

export function binaryFormat(cfg: Config): BinaryFormat {
  return cfg.windows ? "pe" : cfg.darwin ? "macho" : "elf";
}

/**
 * Static initializers the runtime libraries contribute on each target — the
 * allowlist for that target and nothing wider, so an entry that starts
 * showing up somewhere new is noticed too. bun, JSC and WTF add none (WTF's
 * NeverDestroyed / LazyNeverDestroyed exist so they don't have to); a
 * `_GLOBAL__sub_I_<file>` from one of ours is the thing to catch, in debug
 * builds as much as release.
 *
 * JSC/WTF/bmalloc come from the prebuilt WebKit tarball, so "none" for them is
 * a statement about oven-sh/WebKit's build, not about flags set here. It
 * holds for the release tarball (a linux-x64 bun-profile linked against it has
 * exactly the runtime's eight entries below). If another lane's tarball turns
 * out to carry an initializer, fix it in oven-sh/WebKit; if it has to be
 * tolerated meanwhile, give it a list of its own here named for the tarball,
 * not an entry in this one.
 */
function runtimeInitializers(cfg: Config): string[] {
  const gnu = cfg.linux && cfg.abi === "gnu";
  const musl = cfg.linux && cfg.abi === "musl";
  const android = cfg.linux && cfg.abi === "android";

  // mimalloc's process attach hook: every target.
  const initializers = ["_ZL17mi_process_attachv"];
  if (gnu || musl) {
    // crtbegin.o (GCC's crt objects).
    initializers.push("frame_dummy");
  }
  if (cfg.freebsd) {
    // FreeBSD's crtbegin registers Objective-C classes (a no-op for us).
    initializers.push("register_classes");
  }
  if (gnu) {
    // Rust std captures argv from .init_array on glibc only.
    initializers.push("_R*3std3sys4args4unix3imp15ARGV_INIT_ARRAY*");
    // libstdc++ is linked statically on glibc and brings its own
    // iostream/locale/error-category tables (which ones depends on the
    // libstdc++ version; the sysroot's gcc-13 has all seven).
    initializers.push(
      "_GLOBAL__sub_I_eh_alloc.cc",
      "_GLOBAL__sub_I_cxx11_locale_inst.cc",
      "_GLOBAL__sub_I_cxx11_wlocale_inst.cc",
      "_GLOBAL__sub_I_ios_errcat.cc",
      "_GLOBAL__sub_I_locale_inst.cc",
      "_GLOBAL__sub_I_system_error.cc",
      "_GLOBAL__sub_I_wlocale_inst.cc",
    );
  }
  if (cfg.arm64 && (cfg.linux || cfg.freebsd)) {
    // Rust std's aarch64 outline-atomics (LSE) probe.
    initializers.push("_R*3std3sys18configure_builtins13RUST_LSE_INIT*");
  }
  if (cfg.arm64 && android) {
    // compiler-rt's outline-atomics probe and bionic's cpu-feature init.
    initializers.push("init_have_lse_atomics", "__init_cpu_features");
  }
  if (cfg.arm64 && cfg.freebsd) {
    // compiler-rt's outline-atomics probe and its cpu-feature init. clang 23
    // made -moutline-atomics the FreeBSD aarch64 default
    // (FreeBSD::IsAArch64OutlineAtomicsDefault), so both our objects and the
    // prebuilt WebKit's call the __aarch64_* helpers that bring these in.
    initializers.push("init_have_lse_atomics", "__init_cpu_features");
  }
  if (cfg.fuzzilli && gnu) {
    // -fsanitize-coverage: the constructor that hands the guards to
    // FuzzilliREPRL.cpp (one for the binary, bun's objects and the -coverage
    // WebKit's share it), and the two of clang's runtime, which the flag
    // links (flags.ts).
    initializers.push(
      "sancov.module_ctor_trace_pc_guard",
      "_GLOBAL__sub_I_sanitizer_common_libcdep.cpp",
      "_GLOBAL__sub_I_ubsan_init_standalone.cpp",
    );
  }
  return initializers;
}

/**
 * Imports that would mean a toolchain feature bun builds without has crept
 * in. The C++ runtime is static on glibc/Android/Windows and libc++ is part
 * of the OS on macOS, so there the exception machinery must not be imported
 * at all; musl and FreeBSD load libstdc++/libc++ dynamically and legitimately
 * import guard/pure-virtual/typeid helpers from it, so only the throw path is
 * banned there. Emulated TLS and libatomic calls are banned everywhere.
 */
function requiredImports(cfg: Config): string[] {
  if (!cfg.hardened) return [];
  return [
    "__stack_chk_fail",
    ...(cfg.abi === "gnu" && cfg.release && !cfg.asan ? ["__memcpy_chk", "__snprintf_chk"] : []),
  ];
}

/**
 * What the macOS executable may not export, whatever src/symbols.txt lists: the operators that dyld looks up in an
 * executable when a process starts (sTreatAsWeak in dyld). dyld points every use in the shared cache at one that the
 * executable exports. That cost each start of bun 2 to 5 ms of CPU time, and 2 to 8 MB of memory on macOS 14 and 15
 * (oven-sh/bun#49439).
 */
const operatorsThatDyldRebinds = [
  ...replacedOperatorNewSymbols,
  "_ZnwmSt19__type_descriptor_t",
  "_ZnamSt19__type_descriptor_t",
];

/**
 * The C++ functions that the macOS executable imports (`*` wildcards). Code in the executable has its own operator
 * new and operator delete, and every other image has those of libc++abi.dylib (MimallocOverrideDarwin.cpp). So no
 * code of libc++.1.dylib may release or grow a block that the executable allocated: the system allocator ends the
 * process on a block of mimalloc. The other direction is fine (std::to_string): the executable's operator delete
 * gives a block back to its owner.
 *
 * The question is about a class and every use the executable can make of it, not about one function. The code that
 * releases can be a virtual member behind an imported vtable (`_ZTV`, `_ZTT`), or no import at all: std::thread
 * imports nothing that releases, and the dylib deletes the executable's `__thread_struct` when the thread exits.
 *   - No object of the class can carry a block across: list the name here.
 *   - One can, and the class is an extern template (std::string): instantiate it in MimallocOverrideDarwin.cpp.
 *   - One can, and there is nothing to instantiate: it stays out, and `forbiddenImports` names it.
 * A debug build is not held to the list: it can import what the optimizer removes from a release build.
 */
const importedCxxFunctions = [
  // A control block releases itself in its own virtual function, which is code of the executable.
  "_ZNKSt3__119__shared_weak_count*",
  "_ZNSt3__119__shared_weak_count*",
  "_ZNSt3__111__call_once*",
  "_ZNSt3__112__next_primeEm",
  "_ZNSt3__115system_categoryEv",
  "_ZNSt3__118condition_variable*",
  "_ZNSt3__15mutex*",
  "_ZNSt3__16__sortI*",
  "_ZNSt3__16chrono12steady_clock3nowEv",
  "_ZNSt3__19to_stringE*",
  // They read the path.
  "_ZNSt3__14__fs10filesystem8__statusERKNS1_4pathEPNS_10error_codeE",
  "_ZNSt3__14__fs10filesystem16__symlink_statusERKNS1_4pathEPNS_10error_codeE",
  // From libc++abi.dylib.
  "_ZSt13set_terminatePFvvE",
  "_ZSt15get_new_handlerv",
  "_ZSt7nothrow",
  "_ZSt9terminatev",
];

function forbiddenImports(cfg: Config): string[] {
  // Emulated TLS and libatomic calls: nowhere.
  const forbidden = ["__emutls_*", "__atomic_*"];
  if (cfg.windows) {
    forbidden.push("_CxxThrowException", "__CxxFrameHandler*");
    return forbidden;
  }
  // The Itanium C++ throw path: nowhere (bun is -fno-exceptions).
  forbidden.push(
    "__cxa_throw",
    "__cxa_rethrow",
    "__cxa_allocate_exception",
    "__cxa_begin_catch",
    "__gxx_personality_*",
  );
  if (cfg.darwin || (cfg.linux && cfg.abi !== "musl")) {
    // C++ runtime static (glibc, Android) or part of the OS (macOS): the
    // unwinder entry must not be imported either.
    forbidden.push("_Unwind_Resume");
  }
  if (overridesDarwinAllocator(cfg)) {
    // Everything linked into the executable allocates from mimalloc
    // (MimallocOverrideDarwin.cpp). An import of one of these is code that
    // reached the system allocator around it.
    forbidden.push(...replacedLibcAllocationSymbols, ...replacedOperatorNewSymbols);
    // Code of libc++.1.dylib that releases or grows a block of the executable (see importedCxxFunctions).
    forbidden.push(
      // A character type that MimallocOverrideDarwin.cpp does not instantiate.
      "_ZNSt3__112basic_stringI*",
      // std::thread, std::async: the dylib deletes the executable's __thread_struct when the thread exits.
      "_ZNSt3__115__thread_struct*",
      "_ZNSt3__119__thread_local_dataEv",
      // A stream that holds a std::string of the executable: basic_stringbuf::overflow grows it.
      "_ZNSt3__115basic_stringbufI*",
      "_ZTVNSt3__115basic_stringbufI*",
      // They change a std::filesystem::path of the executable.
      "_ZNSt3__14__fs10filesystem4path17replace_extensionERKS2_",
      "_ZNSt3__14__fs10filesystem4path8iterator11__incrementEv",
      "_ZNSt3__14__fs10filesystem4path8iterator11__decrementEv",
    );
  }
  if (cfg.linux && cfg.abi !== "musl") {
    // …nor the function-local-static guards (musl/FreeBSD/macOS take them
    // from the shared libstdc++/libc++ legitimately).
    forbidden.push("__cxa_guard_*");
  }
  if (cfg.linux && cfg.abi === "gnu") {
    // glibc loads libgcc_s for it at its first use, which a hardened program refuses.
    forbidden.push("pthread_exit");
  }
  return forbidden;
}

/**
 * TEMPORARY: exports bun.exe has only because the prebuilt WebKit's bmalloc is
 * compiled with BEXPORT=__declspec(dllexport) (bmalloc/BExport.h has no
 * static-build carve-out the way WTF's export macros do), so every bmalloc.lib
 * member the link pulls carries `-export:` directives. Remove once
 * oven-sh/WebKit builds bmalloc with BEXPORT empty (`-DBEXPORT=`); the export
 * check then holds bun.exe to the Node-API / V8 / libuv set alone.
 *
 * The 23 names, from `llvm-readobj --coff-exports` on a released
 * bun-windows-x64 bun.exe: 22 MSVC-mangled members of namespace bmalloc
 * (`bmalloc::api::*`, `bmalloc::Mutex::lockSlowCase`, `bmalloc::Environment`'s
 * constructor, `bmalloc::systemHeapCache`, the StaticPerProcess storage of
 * Environment and SystemHeap) — every one contains `@bmalloc@@`, hence the
 * pattern, which is as narrow as a pattern over mangled names gets — and the
 * C symbol `g_config` (bmalloc/libpas' GigacageConfig slot array).
 */
const PREBUILT_BMALLOC_DLLEXPORTS = {
  exact: ["g_config"],
  patterns: ["?*@bmalloc@@*"],
};

/**
 * Code that only the AoT compiler's tests use. Bun hands the engine the program as bytes, so nothing in Bun reads or
 * writes IR text: in WebKit the lexer, parser and printer of IR text are sources of testaot alone, and in bun_aot the
 * printer is behind the `ir_text` feature. The rest is declared in the engine's own headers but defined under WebKit's
 * aot/tests/, which only testaot links: the printer and parser of the walk's Code, the parser of summaries, and the
 * procedures that the back end's tests build and run.
 */
function testOnlySymbols(cfg: Config): string[] | undefined {
  if (cfg.assertions) return undefined;
  return [
    "*3JSC3AOT5Typed5Lexer*",
    "*3JSC3AOT5Typed10TextParser*",
    "*3JSC3AOT5Typed12parseProgram*",
    "*3JSC3AOT5Typed11parseFields*",
    "*3JSC3AOT5Typed12parseVariant*",
    "*3JSC3AOT5Typed18WireProgramBuilder*",
    "*3JSC3AOT5Typed9IRPrinter*",
    "*3JSC3AOT5Typed11printFields*",
    "*3JSC3AOT5Typed12printVariant*",
    "*3JSC3AOT5Typed12printProgram*",
    "*3JSC3AOT5Typed13printFunction*",
    "*3JSC3AOT5Typed9printBody*",
    "*3JSC3AOT5Typed10printValue*",
    "*3JSC3AOT5Typed15printTerminator*",
    // Only the overload that takes a Program: the one that takes a TypeReader (ir/AOTTypeText.h) is the library's.
    "*3JSC3AOT5Typed9printTypeERN3WTF11PrintStreamERKNS1_7ProgramE*",
    "*3JSC3AOT5Typed11printString*",
    "*3JSC3AOT5Typed16printPropertyKey*",
    "*3JSC3AOT5Typed9printCode*",
    "*3JSC3AOT5Typed9parseCode*",
    "*3JSC3AOT5Typed10walkToText*",
    "*3JSC3AOT5Typed14parseSummaries*",
    "*3JSC3AOT7Machine13TestProcedure*",
    "*3JSC3AOT7Machine20buildRandomProcedure*",
    "*builtinTableRuntimeFunctionTokens*",
    "*7bun_aot2ir5print*",
    "*7bun_aot2ir10print_body*",
    "*7bun_aot2ir11print_names*",
    "*7bun_aot2ir9generated10entry_text*",
    "*7bun_aot2ir9generated11record_text*",
    "*RUNTIME_FUNCTION_TOKENS*",
  ];
}

/**
 * An `always_inline` C++ function that only Rust calls. It stays behind if the CPU features of the two halves do not
 * let LTO inline it: rustCpuTargetFlags() in rust.ts.
 */
function inlinedSymbols(cfg: Config): string[] {
  return cfg.lto && rustLtoInLink(cfg) && linksWithLld(cfg) && !cfg.hardened ? ["*highway_brotli_short_codes"] : [];
}

/**
 * The Windows `.bin/` shim (src/install/windows-shim): `bun install` writes a copy of it next to every package
 * binary, and it runs on every `bun run` of one. It is freestanding: no CRT, no allocator, no formatting machinery,
 * raw NT calls. Everything here is that property stated as a check.
 */
export function shimExpectations(): BinaryExpectations {
  return {
    format: "pe",
    exports: { exact: [], patterns: [] },
    // kernel32 and ntdll are in every Windows process; anything else is a DLL load added to every launch.
    neededLibs: { names: ["KERNEL32.dll", "ntdll.dll"], exact: true },
    forbiddenImports: [],
    importedSymbols: [
      "CreateProcessW",
      "GetConsoleMode",
      "GetExitCodeProcess",
      "GetLastError",
      "NtClose",
      "NtCreateFile",
      "NtReadFile",
      "NtWriteFile",
      "RtlExitUserProcess",
      "SetConsoleCtrlHandler",
      "SetConsoleMode",
      "WaitForSingleObject",
    ],
    // 8 KiB today. A panic path that formats a message, or an allocator, shows up as tens of KiB.
    maxFileSize: 16 * 1024,
    minOSVersion: "6.0",
    pe: {
      dllCharacteristics: ["DYNAMIC_BASE", "HIGH_ENTROPY_VA", "NX_COMPAT", "TERMINAL_SERVER_AWARE"],
      subsystem: "IMAGE_SUBSYSTEM_WINDOWS_CUI",
    },
  };
}

/** Of `elf`, what the program headers and the dynamic section answer. */
type ElfLayout = Pick<
  NonNullable<BinaryExpectations["elf"]>,
  "type" | "execStack" | "rwxLoad" | "relro" | "bindNow" | "tlsSegment"
>;

/** The stripped `bun`, the file that ships: whatever `binaryExpectations()` says that is read without a symbol table. ELF only. */
export function strippedExpectations(cfg: Config): (Omit<BinaryExpectations, "elf"> & { elf: ElfLayout }) | undefined {
  const expect = binaryExpectations(cfg);
  if (expect.elf === undefined) return undefined;
  delete expect.staticInitializers;
  delete expect.forbiddenSymbols;
  delete expect.debugInfo;
  const { type, execStack, rwxLoad, relro, bindNow, tlsSegment } = expect.elf;
  return { ...expect, elf: { type, execStack, rwxLoad, relro, bindNow, tlsSegment } };
}

export function binaryExpectations(cfg: Config): BinaryExpectations {
  const format = binaryFormat(cfg);
  const src = (f: string) => join(cfg.cwd, "src", f);
  // A sanitizer build links its runtime and gains a module constructor per
  // translation unit; those are
  // properties of the flavour, so the library set is opened up for them and
  // the initializer audit is skipped there. Debug and release are held to
  // the same list: an initializer that only -O2 folds away is still one we
  // wrote (make it constexpr/constinit instead).
  const sanitizerLibs = cfg.asan ? ["*clang_rt.asan*", "libgcc_s.so.1"] : [];
  // Android: -llog (WTF's logging goes to logcat) is linked --as-needed, so
  // liblog.so is NEEDED exactly when a live __android_log_* reference
  // survives — a system library either way, allowed rather than pinned.
  // --webkit=local on Linux links the host's ICU (bun.ts systemLibs); the
  // prebuilt bundles its own statically. A developer-only flavour, never
  // shipped, so the sonames (libicuuc.so.78 …) are allowed rather than pinned.
  const localWebKitLibs =
    cfg.webkit === "local" && cfg.linux && cfg.abi !== "android"
      ? ["libicudata.so.*", "libicui18n.so.*", "libicuuc.so.*"]
      : [];
  // --fuzzilli=on: clang's coverage runtime needs it.
  const coverageLibs = cfg.fuzzilli && cfg.linux && cfg.abi === "gnu" ? ["libresolv.so.2"] : [];
  const allowedLibs = [
    ...sanitizerLibs,
    ...coverageLibs,
    ...localWebKitLibs,
    ...(cfg.abi === "android" ? ["liblog.so"] : []),
  ];
  const staticInitializers = cfg.asan ? undefined : runtimeInitializers(cfg);
  const forbiddenSymbols = testOnlySymbols(cfg)?.concat(inlinedSymbols(cfg));

  switch (format) {
    case "elf": {
      const gnu = cfg.linux && cfg.abi === "gnu";
      const musl = cfg.linux && cfg.abi === "musl";
      const android = cfg.linux && cfg.abi === "android";
      // A sysroot pins the libc the binary is built against (every CI lane);
      // without one the host's headers decide NEEDED and symbol versions, so
      // the library set is a subset check and the version ceilings are off.
      const pinned = cfg.sysroot !== undefined;

      let neededLibs: string[];
      let maxSymbolVersions: Record<string, string>;
      let versionNames: string[] = [];
      if (gnu) {
        neededLibs = ["libc.so.6", "libdl.so.2", "libm.so.6", "libpthread.so.0"];
        // The static ASan runtime links librt/libresolv, and on x64 it intercepts the one symbol
        // bun otherwise takes from the loader (__tls_get_addr); on aarch64 the stack-protector
        // guard (__stack_chk_guard) is a loader export too, so the loader stays.
        if (cfg.asan) neededLibs.push("libresolv.so.2", "librt.so.1");
        if (!cfg.asan || cfg.arm64) neededLibs.push(cfg.x64 ? "ld-linux-x86-64.so.2" : "ld-linux-aarch64.so.1");
        // glibc 2.17 = RHEL 7 / Amazon Linux 2, the oldest distro generation
        // bun runs on.
        maxSymbolVersions = { GLIBC: "2.17" };
        if (cfg.relr) versionNames = ["GLIBC_ABI_DT_RELR"];
      } else if (musl) {
        // libstdc++/libgcc stay dynamic on musl on purpose: an N-API addon
        // built on Alpine links libstdc++.so.6, and it and bun must share one
        // C++ runtime when it loads (node does the same). glibc links it
        // statically. musl has no symbol versioning.
        neededLibs = [`libc.musl-${cfg.x64 ? "x86_64" : "aarch64"}.so.1`, "libstdc++.so.6"];
        maxSymbolVersions = {};
      } else if (android) {
        neededLibs = ["libc.so", "libdl.so", "libm.so"];
        maxSymbolVersions = {};
        // API 28 (Android 9): bionic's libc nodes up to P, and liblog's up to
        // O for when -llog is live (allowedLibs above).
        versionNames = ["LIBC", "LIBC_N", "LIBC_O", "LIBC_P", "LIBLOG", "LIBLOG_L", "LIBLOG_M", "LIBLOG_O"];
      } else {
        // FreeBSD 13's libc is FBSD_1.7; its libc++/libcxxrt carry
        // GLIBCXX_3.4 / CXXABI_1.3 tags for the libstdc++-compatible subset.
        neededLibs = ["libc++.so.1", "libc.so.7", "libcxxrt.so.1", "libm.so.5", "libthr.so.3"];
        maxSymbolVersions = { FBSD: "1.7", GLIBCXX: "3.4", CXXABI: "1.3" };
      }

      return {
        format,
        exports: {
          versionScript: versionScriptPath(cfg),
          exact: definesLibcFunctions(cfg) ? versionScriptGlobals(libcFunctionsScriptPath(cfg)).patterns : [],
          patterns: [],
        },
        neededLibs: { names: neededLibs, exact: pinned, allowed: allowedLibs },
        ...(pinned && { maxSymbolVersions, versionNames }),
        forbiddenImports: forbiddenImports(cfg),
        requiredImports: requiredImports(cfg),
        ...(staticInitializers && { staticInitializers }),
        ...(forbiddenSymbols && { forbiddenSymbols }),
        elf: {
          // Android requires PIE; everywhere else bun is a fixed-address
          // executable (-fno-pic, see flags.ts). No RELRO / BIND_NOW anywhere:
          // flags.ts links `-z norelro -z lazy` (a startup-time choice from
          // the CMake era, kept as is); recorded so a change is deliberate.
          type: android || cfg.hardened ? "DYN" : "EXEC",
          execStack: false,
          rwxLoad: false,
          relro: cfg.hardened,
          bindNow: cfg.hardened,
          tlsSegment: !android,
        },
        debugInfo: { symtab: true, debugSections: cfg.debugInfo !== "none", compressed: true },
      };
    }

    case "macho":
      return {
        format,
        exports: {
          symbolList: src("symbols.txt"),
          exact: [],
          patterns: [],
          ...(overridesDarwinAllocator(cfg) && { forbidden: operatorsThatDyldRebinds.map(name => `_${name}`) }),
        },
        neededLibs: {
          names: [
            "/usr/lib/libSystem.B.dylib",
            "/usr/lib/libc++.1.dylib",
            "/usr/lib/libicucore.A.dylib",
            "/usr/lib/libresolv.9.dylib",
          ],
          exact: true,
          allowed: sanitizerLibs,
        },
        ...(cfg.osxDeploymentTarget !== undefined && { minOSVersion: cfg.osxDeploymentTarget }),
        forbiddenImports: forbiddenImports(cfg),
        ...(overridesDarwinAllocator(cfg) && !cfg.debug && { cxxImports: importedCxxFunctions }),
        ...(staticInitializers && { staticInitializers }),
        ...(forbiddenSymbols && { forbiddenSymbols }),
        macho: {
          // dyld's weak lookup reads the exports of an executable only where its header has MH_WEAK_DEFINES: with it,
          // an addon's weak stub of a Node-API function gives way to the executable's (oven-sh/bun#19336). ld64.lld
          // sets it because the operators override the weak ones of libc++abi.dylib.
          flags: ["PIE", "TWOLEVEL", "DYLDLINK", ...(overridesDarwinAllocator(cfg) ? ["WEAK_DEFINES"] : [])],
          segmentMaxProt: { __TEXT: "r-x", __DATA_CONST: "rw-", __DATA: "rw-", __LINKEDIT: "r--" },
        },
      };

    case "pe":
      return {
        format,
        exports: {
          symbolList: src("symbols.def"),
          exact: [
            "node_module_register",
            // WTF's out-of-line currentStackPointer (StackPointer.cpp, used
            // when NDEBUG is off) is assembly that carries its own
            // `.drectve -export:` for WTF.dll's sake; statically linked, that
            // directive exports it from bun-debug.exe. Debug builds only.
            ...(cfg.debug ? ["currentStackPointer"] : []),
            ...PREBUILT_BMALLOC_DLLEXPORTS.exact,
          ],
          // Node-API and the V8 / node C++ embedder API are exported from the
          // source with __declspec(dllexport) (NAPI_EXTERN, BUN_EXPORT), the
          // C++ ones under their MSVC-mangled names; symbols.def adds uv_*.
          patterns: [
            "napi_*",
            "node_api_*",
            "?*@v8@@*",
            "?*@node@@*",
            ...PREBUILT_BMALLOC_DLLEXPORTS.patterns,
            // The debug WebKit prebuilt's libpas exports its system-heap entry
            // points the same way (`-export:` directives in the archive
            // members); the release prebuilt has none. Debug builds only.
            ...(cfg.debug ? ["pas_system_heap_*"] : []),
          ],
        },
        neededLibs: {
          names: [
            "ADVAPI32.dll",
            "CRYPT32.dll",
            "IPHLPAPI.DLL",
            "KERNEL32.dll",
            "OLEAUT32.dll",
            "USER32.dll",
            "USERENV.dll",
            "WS2_32.dll",
            "WSOCK32.dll",
            "api-ms-win-core-synch-l1-2-0.dll",
            "bcryptprimitives.dll",
            "ntdll.dll",
            "ole32.dll",
            // Only debug builds keep the WTF code that imports these.
            ...(cfg.debug ? ["SHELL32.dll", "dbghelp.dll"] : []),
          ],
          exact: true,
          allowed: sanitizerLibs,
        },
        minOSVersion: "6.0",
        forbiddenImports: forbiddenImports(cfg),
        // No initializer audit: PE has no symbol table to name .CRT$XCU entries by.
        pe: {
          dllCharacteristics: ["DYNAMIC_BASE", "HIGH_ENTROPY_VA", "NX_COMPAT", "TERMINAL_SERVER_AWARE"],
          subsystem: "IMAGE_SUBSYSTEM_WINDOWS_CUI",
        },
      };
  }
}
