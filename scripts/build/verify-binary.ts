#!/usr/bin/env node
/**
 * Build-time CLI, run as validations of bun's link edge:
 *
 *   verify-binary.ts binary <spec.json>
 *       Static scans of the linked executable against the expectations
 *       configure wrote into <spec.json> (see binary-expectations.ts):
 *       exported symbols, dynamic libraries + symbol-version ceilings,
 *       forbidden imports, static initializers, required strings, hardening
 *       bits, debug info, on Linux arm64 the marks on branch targets, and on
 *       Windows arm64 weak references that LLVM miscompiled.
 *
 *   verify-binary.ts duplicates <nm> <rspfile> <report> [windows arch]
 *       Every object and archive on bun's link line, scanned for a symbol
 *       with two strong external definitions (the linker picks one silently
 *       when the other sits in an archive member it never loads). <report>
 *       also lists weak definitions whose sizes disagree across objects —
 *       the usual face of an ODR violation — without failing on them.
 *       On Windows arm64, also for weak references to variables.
 *
 * Everything is read with the LLVM binutils the build already requires
 * (llvm-nm / llvm-readobj / llvm-objdump), so ELF, Mach-O and PE are all
 * checked from whatever host links them. One line per check on stdout
 * (the build prefixes them `[check]`); violations listed under the line
 * that failed; exit 1 if any did.
 */

import { spawnSync } from "node:child_process";
import { closeSync, fstatSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { type BinaryExpectations, symbolList, versionScriptGlobals } from "./binary-expectations.ts";
import { BuildError, assert } from "./error.ts";
import { unquote } from "./shell.ts";
import { readArchive } from "./trim/archive.ts";
import { CoffObject, IMAGE_COMDAT_SELECT_NODUPLICATES, IMAGE_SYM_CLASS_EXTERNAL } from "./trim/coff-objects.ts";
import { openElf, type SectionHeader } from "./trim/elf-file.ts";

export interface VerifySpec {
  /** Display name (`bun-profile`). */
  name: string;
  exe: string;
  tools: { nm: string; readobj: string; objdump: string; cxxfilt: string };
  expect: BinaryExpectations;
}

// ───────────────────────────────────────────────────────────────────────────
// Plumbing
// ───────────────────────────────────────────────────────────────────────────

function run(tool: string, args: string[]): string {
  const r = spawnSync(tool, args, { encoding: "utf8", maxBuffer: 1 << 30 });
  if (r.error) throw new BuildError(`failed to run ${tool}`, { cause: r.error });
  if (r.status !== 0) throw new BuildError(`${tool} ${args.join(" ")} exited ${r.status}:\n${r.stderr}`);
  return r.stdout;
}

/** Demangle Itanium names (index-aligned with the input; non-mangled names pass through). */
function demangle(cxxfilt: string, names: string[]): string[] {
  if (names.length === 0) return [];
  const r = spawnSync(cxxfilt, [], { input: names.join("\n") + "\n", encoding: "utf8", maxBuffer: 1 << 30 });
  if (r.error || r.status !== 0) throw new BuildError(`failed to run ${cxxfilt}`, { cause: r.error });
  const out = r.stdout.split("\n");
  return names.map((n, i) => out[i] ?? n);
}

/** `*`-wildcard match (whole string). */
function globToRegExp(patterns: string[]): RegExp {
  if (patterns.length === 0) return /(?!)/;
  const alt = patterns.map(p => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")).join("|");
  return new RegExp(`^(?:${alt})$`);
}

function versionLeq(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y;
  }
  return true;
}

type CheckName =
  | "exports"
  | "dynamic libraries"
  | "imports"
  | "static initializers"
  | "symbols"
  | "strings"
  | "hardening"
  | "branch targets"
  | "debug info"
  | "size"
  | "weak references";

/**
 * What a violation of each check means for the shipped binary and what the
 * usual fix is — printed under the violations, because the tempting reaction
 * to "unexpected X" is to add X to the expected list, and for most of these
 * that is the one change that should be a deliberate product decision.
 */
const GUIDANCE: Record<CheckName, string[]> = {
  "dynamic libraries": [
    "A new NEEDED/dylib/DLL entry is a new runtime requirement on every machine that runs bun:",
    "the binary will not start where that library (at that soname) is absent, and sonames",
    "change across OS major versions — bun 1.4.0 stopped launching on FreeBSD 15 because it",
    "had picked up libutil.so.9. Likewise a raised GLIBC_/FBSD_ version raises the minimum",
    "OS release bun supports. Default fix: link that code statically or avoid the call;",
    "only extend binary-expectations.ts if shipping the new requirement is the intent.",
  ],
  exports: [
    "An exported symbol is ABI other binaries (native addons) can bind to, and it defeats",
    "dead-stripping and internalization for everything reachable from it. Exports are meant",
    "to come only from the lists in src/ (linker.lds, symbols.txt, symbols.def, NAPI_EXTERN /",
    "BUN_EXPORT in code); a stray one is usually a vendored header's __declspec(dllexport)",
    'or visibility("default"). Fix the declaration rather than extending the list.',
  ],
  imports: [
    "These imports mean a toolchain feature bun builds without has crept into some object",
    "(C++ exceptions / RTTI runtime, emulated TLS, libatomic calls). Find the object that",
    "references the symbol (llvm-nm -A over the link inputs) and fix its compile flags.",
    "malloc, free, operator new and their relatives on macOS: MimallocOverrideDarwin.cpp defines",
    "them for the whole link, so an import means it lacks the one that is listed. Add it there.",
  ],
  "static initializers": [
    "A static initializer runs before main() on every start of every bun process, in",
    "unspecified order relative to the others, and its page is dirtied even if the feature",
    "is never used. bun, JSC and WTF have none by policy: use a function-local static,",
    "WTF::LazyNeverDestroyed / NeverDestroyed, or constinit. The symbol name says which",
    "translation unit added it (_GLOBAL__sub_I_<file>).",
  ],
  symbols: [
    "This code is there for tests and debugging and must not ship: the linker kept it because",
    "something reachable refers to it. Find the caller (llvm-nm -A --undefined-only over the link",
    "inputs) and compile the call out of this flavour, as binary-expectations.ts says for the list.",
    "A highway_* function means that LTO does not inline C++ into Rust: -mllvm -pass-remarks-missed=inline says why.",
  ],
  strings: [
    "Each text is a message of a part of a build with --hardened-malloc=on that keeps kinds of memory apart (bun_malloc,",
    "WebKit's bmalloc, bun_global_allocator). One that is absent means that this part was compiled without its switch",
    "(BUN_HARDENED_MALLOC, --cfg=bun_hardened_malloc), or that the message was reworded there.",
  ],
  hardening: [
    "These bits are process-wide exploit mitigations / layout guarantees (non-executable",
    "stack, no writable+executable mapping, ASLR flags). Losing one is almost always an",
    "unintended side effect of a linker-flag or toolchain change; find that change.",
  ],
  "branch targets": [
    "This build guards its code (src/runtime/bin_entry/branch_targets.rs): a branch through a register to an instruction",
    "that is not BTI, PACIASP or PACIBSP ends the process. Compilers mark what they generate. In assembly, put `hint #34`",
    "where a call arrives and `hint #36` where a jump does. A library of the sysroot belongs in src/unmarked-code.ld.",
  ],
  size: [
    "This program is written to stay tiny (no CRT, no allocator, no formatting). A jump in size",
    "means one of those came in: look for a new panic message, a `core::fmt` use, or a new dependency.",
  ],
  "weak references": [
    "For Windows arm64, ThinLTO in LLVM 23 marks a weak declaration dso_local when the definition is bitcode",
    "from clang, and then loads from the symbol where it means to take its address. Addresses are in the .map",
    "beside the executable. Drop __attribute__((weak)) from the declaration if the symbol is always there,",
    "or compile the file that refers to it with -fno-lto.",
  ],
  "debug info": [
    "The profile binary is what crash reports and profilers are symbolized against; it",
    "must keep its symbol table and (compressed) debug sections. A missing piece usually",
    "means a strip/objcopy step or a -g flag change applied to the wrong artifact.",
  ],
};

interface CheckResult {
  name: CheckName;
  /** `<count> <noun>` — the one thing printed when the check passes. */
  summary: string;
  violations: string[];
  /** What was found, itemized; printed only alongside violations. */
  details: string[];
  ms: number;
}
const results: CheckResult[] = [];
let checkStarted = performance.now();
function report(name: CheckName, summary: string, violations: string[] = [], details: string[] = []): void {
  const now = performance.now();
  results.push({ name, summary, violations, details, ms: now - checkStarted });
  checkStarted = now;
}
const formatMs = (ms: number): string => (ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);

/** Compare a found set against an expected set: extras are always violations, absentees only when `exact`. */
function setDifference(
  found: Iterable<string>,
  expected: Iterable<string>,
  exact = true,
  normalize = (s: string) => s,
): string[] {
  const f = new Map([...found].map(s => [normalize(s), s]));
  const e = new Map([...expected].map(s => [normalize(s), s]));
  return [
    ...[...f].filter(([k]) => !e.has(k)).map(([, v]) => `+ ${v} (not expected)`),
    ...(exact ? [...e].filter(([k]) => !f.has(k)).map(([, v]) => `- ${v} (expected, absent)`) : []),
  ];
}

/** The export allowlist: the spec's literals plus whatever the referenced files in src/ list right now. */
function expectedExports(expect: BinaryExpectations): { exact: Set<string>; pat: RegExp; dpat: RegExp } {
  const fromScript =
    expect.exports.versionScript !== undefined ? versionScriptGlobals(expect.exports.versionScript) : undefined;
  const fromList = expect.exports.symbolList !== undefined ? symbolList(expect.exports.symbolList) : [];
  return {
    exact: new Set([...expect.exports.exact, ...fromList]),
    pat: globToRegExp([...expect.exports.patterns, ...(fromScript?.patterns ?? [])]),
    dpat: globToRegExp(fromScript?.demangledPatterns ?? []),
  };
}

/** Dynamic-library set vs expectations: `names` (exact or superset per `exact`); extras matching `allowed` are fine. */
function libraryDifference(
  found: string[],
  expect: BinaryExpectations["neededLibs"],
  normalize = (s: string) => s,
): string[] {
  const names = new Set(expect.names.map(normalize));
  const allowed = globToRegExp((expect.allowed ?? []).map(normalize));
  return setDifference(
    found.filter(f => names.has(normalize(f)) || !allowed.test(normalize(f))),
    expect.names,
    expect.exact,
    normalize,
  );
}

/** `llvm-readobj` LLVM-style output → the `{ ... }` blocks that start with `<kind> {`. */
function blocks(text: string, kind: string): string[] {
  const out: string[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(/^(\s*)(\S+) \{\s*$/);
    if (!m || m[2] !== kind) continue;
    const indent = m[1]!.length;
    let j = i + 1;
    while (j < lines.length && !(lines[j]!.startsWith(" ".repeat(indent) + "}") && lines[j]!.trim() === "}")) j++;
    out.push(lines.slice(i + 1, j).join("\n"));
    i = j;
  }
  return out;
}
const field = (block: string, key: string): string | undefined =>
  block.match(new RegExp(`^\\s*${key}: (.*)$`, "m"))?.[1]?.trim();
/** Names inside every `<listKey> [ … ]` list of a readobj block. */
const flagNames = (block: string, listKey: string): string[] => {
  const out: string[] = [];
  for (const m of block.matchAll(new RegExp(`${listKey} \\[[^\\]]*\\]`, "gs")))
    for (const x of m[0].matchAll(/^\s+([A-Z][A-Z0-9_]+)(?: \(0x[0-9A-Fa-f]+\))?\s*$/gm)) out.push(x[1]!);
  return out;
};

/** `llvm-objdump --macho --private-headers` → one text block per load command. */
const loadCommands = (priv: string): { cmd: string; text: string }[] =>
  priv
    .split(/^Load command \d+\s*$/m)
    .slice(1)
    .map(text => ({ cmd: text.match(/^\s*cmd (\S+)/m)?.[1] ?? "", text }));

/** Symbol table as address-sorted [addr, name] for symbolizing initializer pointers. */
function symbolTable(
  nm: string,
  exe: string,
): {
  lookup(addr: bigint): string | undefined;
  around(addr: bigint): { name: string; distance: bigint };
  size: number;
  names: string[];
} {
  const text = run(nm, ["--defined-only", "--numeric-sort", "--no-demangle", exe]);
  const addrs: bigint[] = [];
  const names: string[] = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^([0-9a-fA-F]+) \S (.+)$/);
    if (!m) continue;
    addrs.push(BigInt("0x" + m[1]!));
    names.push(m[2]!);
  }
  const exact = new Map<bigint, string>();
  for (let i = 0; i < addrs.length; i++) if (!exact.has(addrs[i]!)) exact.set(addrs[i]!, names[i]!);
  const around = (addr: bigint) => {
    // `$x` and `$d` say where code and data begin.
    const index = addrs.findLastIndex((start, i) => start <= addr && !names[i]!.startsWith("$"));
    return { name: names[index]!, distance: addr - addrs[index]! };
  };
  return { lookup: a => exact.get(a) ?? exact.get(a & ~1n), around, size: addrs.length, names };
}

/** An executable without a symbol table would pass for the wrong reason. */
function forbiddenSymbolViolations(names: string[], forbidden: string[]): string[] {
  if (names.length === 0) return ["the executable has no symbol table, so nothing can be said"];
  const pat = globToRegExp(forbidden);
  return names.filter(name => pat.test(name)).map(name => `+ ${name} (forbidden symbol)`);
}

function readAt(path: string, offset: number, length: number): Buffer {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(length);
    readSync(fd, buf, 0, length, offset);
    return buf;
  } finally {
    closeSync(fd);
  }
}

// ───────────────────────────────────────────────────────────────────────────
// ELF
// ───────────────────────────────────────────────────────────────────────────

function verifyElf(spec: VerifySpec): void {
  const { nm, readobj } = spec.tools;
  const { exe, expect } = spec;
  const info = run(readobj, [
    "--file-header",
    "--program-headers",
    "--sections",
    "--dynamic-table",
    "--needed-libs",
    "--version-info",
    exe,
  ]);

  // 1. exports (`name@@VERSION` → name; demangled separately, index-aligned,
  // for a version script's `extern "C++"` patterns)
  const dynsyms = run(nm, ["--dynamic", "--defined-only", "--extern-only", "--no-demangle", exe])
    .split("\n")
    .map(l => l.match(/^([0-9a-fA-F]+) \S (.+?)(?:@@?[A-Za-z0-9_.]+)?$/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map(m => ({ addr: BigInt("0x" + m[1]!), name: m[2]! }));
  const exported = dynsyms.map(d => d.name);
  {
    const demangled = demangle(spec.tools.cxxfilt, exported);
    const { exact, pat, dpat } = expectedExports(expect);
    // A non-PIE executable "defines" the libc data it touches (environ,
    // stdout, tzname …) through copy relocations; those are libc's exports,
    // not ours.
    const copyRelocated = new Set(
      blocks(run(readobj, ["--dyn-relocations", "--expand-relocs", exe]), "Relocation")
        .filter(b => /_COPY\b/.test(field(b, "Type") ?? ""))
        .map(b => BigInt(field(b, "Offset")!)),
    );
    const bad = exported.filter(
      (s, i) => !exact.has(s) && !pat.test(s) && !dpat.test(demangled[i] ?? "") && !copyRelocated.has(dynsyms[i]!.addr),
    );
    report(
      "exports",
      `${exported.length - copyRelocated.size} exported symbols`,
      bad.map(s => `+ ${s} (not in the export list)`),
    );
  }

  // 2. needed libs + symbol version ceilings
  {
    const needed = (info.match(/NeededLibraries \[([^\]]*)\]/)?.[1] ?? "")
      .split("\n")
      .map(s => s.trim())
      .filter(s => s.length > 0);
    const violations = libraryDifference(needed, expect.neededLibs);
    // Only what we *require* (verneed), not the versions we define (verdef).
    const verneed = info.match(/VersionRequirements \[[\s\S]*?\n\]/)?.[0] ?? "";
    const maxSeen = new Map<string, string>();
    for (const m of verneed.matchAll(/Name: ([A-Za-z+]+)_([0-9][0-9.]*)\s*$/gm)) {
      const [, prefix, ver] = m as unknown as [string, string, string];
      const cur = maxSeen.get(prefix);
      if (cur === undefined || !versionLeq(ver, cur)) maxSeen.set(prefix, ver);
    }
    if (expect.maxSymbolVersions !== undefined) {
      // Version nodes without a number are requirements too: GLIBC_ABI_DT_RELR
      // (packed relative relocations, glibc >= 2.36) and GLIBC_PRIVATE would
      // both raise or break the floor while passing a numeric ceiling; bionic
      // names all of its nodes that way (LIBC_N, LIBC_O, …), listed in
      // versionNames.
      const allowedNames = new Set(expect.versionNames ?? []);
      for (const m of verneed.matchAll(/^\s*Name: (\S+)\s*$/gm)) {
        const name = m[1]!;
        if (!/^[A-Za-z+]+_[0-9][0-9.]*$/.test(name) && !allowedNames.has(name))
          violations.push(`${name} required (not an expected version node: raises or breaks the libc floor)`);
      }
      for (const [prefix, ver] of maxSeen) {
        const ceiling = expect.maxSymbolVersions[prefix];
        if (ceiling === undefined) violations.push(`+ ${prefix}_${ver} (no ${prefix} versioned imports expected)`);
        else if (!versionLeq(ver, ceiling))
          violations.push(`${prefix}_${ver} required, ceiling is ${prefix}_${ceiling}`);
      }
    }
    report("dynamic libraries", `${needed.length} shared libraries`, violations, [
      ...needed,
      ...[...maxSeen].map(([p, v]) => `max ${p}_${v}`),
    ]);
  }

  // 3. forbidden imports
  const imported = run(nm, ["--dynamic", "--undefined-only", "--format=just-symbols", "--no-demangle", exe])
    .split("\n")
    .map(s => s.replace(/@.*$/, ""))
    .filter(s => s.length > 0);
  {
    const pat = globToRegExp(expect.forbiddenImports);
    const bad = imported.filter(s => pat.test(s));
    const missing = (expect.requiredImports ?? []).filter(s => !imported.includes(s));
    report("imports", `${imported.length} imported symbols`, [
      ...bad.map(s => `+ ${s} (forbidden import)`),
      ...missing.map(s => `- ${s} (required import)`),
    ]);
  }

  const sections = blocks(info, "Section");
  const section = (name: string) =>
    sections.find(b => field(b, "Name")?.startsWith(name + " ") || field(b, "Name") === name);

  // 4. static initializers
  if (expect.staticInitializers !== undefined) {
    const violations: string[] = [];
    const names: string[] = [];
    const init = section(".init_array");
    if (init !== undefined) {
      const size = Number(field(init, "Size"));
      const offset = Number(field(init, "Offset"));
      const addr = BigInt(field(init, "Address")!);
      const isDyn = /Type: SharedObject/.test(info);
      let ptrs: bigint[] = [];
      const raw = readAt(exe, offset, size);
      for (let i = 0; i + 8 <= size; i += 8) ptrs.push(raw.readBigUInt64LE(i));
      if (isDyn) {
        // PIE: the slots are filled by R_*_RELATIVE relocations; take the addends.
        const rel = run(readobj, ["--relocations", "--expand-relocs", exe]);
        const addends = new Map<bigint, bigint>();
        for (const b of blocks(rel, "Relocation")) {
          // RELR-packed entries carry their addend in place (no Addend field):
          // the raw slot value is already the link-time address.
          const addend = field(b, "Addend");
          if (!/RELATIVE/.test(field(b, "Type") ?? "") || addend === undefined) continue;
          addends.set(BigInt(field(b, "Offset")!), BigInt(addend));
        }
        ptrs = ptrs.map((p, i) => addends.get(addr + BigInt(8 * i)) ?? p);
      }
      const syms = symbolTable(nm, exe);
      const allowed = globToRegExp(expect.staticInitializers);
      for (const p of ptrs) {
        const name = syms.lookup(p) ?? `0x${p.toString(16)}`;
        names.push(name);
        if (!allowed.test(name)) violations.push(`+ ${name} (new static initializer)`);
      }
    }
    report("static initializers", `${names.length} static initializers`, violations, names);
  }

  if (expect.forbiddenSymbols !== undefined) {
    const { names } = symbolTable(nm, exe);
    report("symbols", `${names.length} defined symbols`, forbiddenSymbolViolations(names, expect.forbiddenSymbols));
  }

  // 5. hardening
  if (expect.elf !== undefined) {
    const violations: string[] = [];
    const type = /Type: SharedObject/.test(info) ? "DYN" : /Type: Executable/.test(info) ? "EXEC" : "?";
    if (type !== expect.elf.type) violations.push(`ELF type ${type}, expected ${expect.elf.type}`);
    const phdrs = blocks(info, "ProgramHeader");
    const flagsOf = (b: string) => flagNames(b, "Flags");
    const stack = phdrs.find(b => /PT_GNU_STACK/.test(field(b, "Type") ?? ""));
    if (stack === undefined || flagsOf(stack).includes("PF_X")) violations.push("PT_GNU_STACK missing or executable");
    for (const b of phdrs) {
      if (!/PT_LOAD/.test(field(b, "Type") ?? "")) continue;
      const f = flagsOf(b);
      if (f.includes("PF_W") && f.includes("PF_X")) violations.push(`PT_LOAD at ${field(b, "VirtualAddress")} is RWX`);
    }
    const relro = phdrs.some(b => /PT_GNU_RELRO/.test(field(b, "Type") ?? ""));
    if (relro !== expect.elf.relro)
      violations.push(
        `PT_GNU_RELRO ${relro ? "present" : "absent"}, expected ${expect.elf.relro ? "present" : "absent"}`,
      );
    const bindNow = /BIND_NOW|\bNOW\b/.test(info.match(/DynamicSection \[[\s\S]*?\n\]/)?.[0] ?? "");
    if (bindNow !== expect.elf.bindNow) violations.push(`BIND_NOW ${bindNow}, expected ${expect.elf.bindNow}`);
    const tlsSegment = phdrs.some(b => /PT_TLS/.test(field(b, "Type") ?? ""));
    if (tlsSegment !== expect.elf.tlsSegment)
      violations.push(
        `PT_TLS ${tlsSegment ? "present" : "absent"}, expected ${expect.elf.tlsSegment ? "present" : "absent"}` +
          (tlsSegment ? ": some thread-locals are not emulated TLS" : ""),
      );
    const props = [type, "nx-stack", "no-rwx", ...(relro ? ["relro"] : []), ...(bindNow ? ["bind-now"] : [])];
    report("hardening", `${props.length} hardening properties`, violations, props);
  }

  if (expect.addressesThatNothingBranchesTo !== undefined) {
    const file = openElf(exe, "r")!;
    closeSync(file.fd);
    const { taken, unmarked, unguardedSections } = unmarkedBranchTargets(file.sections, index =>
      readAt(exe, file.sections[index]!.offset, file.sections[index]!.size),
    );
    const { around } = symbolTable(nm, exe);
    const allowed = globToRegExp(expect.addressesThatNothingBranchesTo);
    report("branch targets", `${taken} addresses of code are taken`, [
      ...(taken > 0 ? [] : ["no code was found, so nothing can be said"]),
      ...unguardedSections.map(name => `+ ${name} (lies behind .text.unmarked, so it is not guarded)`),
      ...unmarked
        .map(address => around(BigInt(address)))
        .filter(({ name }) => !allowed.test(name))
        .map(({ name, distance }) => `+ ${name}+${distance} (no mark)`),
    ]);
  }

  // 8. debug info / symtab
  if (expect.debugInfo !== undefined) {
    const violations: string[] = [];
    const symtab = section(".symtab") !== undefined;
    // DWARF only: rustc's `.debug_gdb_scripts` (a one-line loader hint in
    // debug builds) is not debug info and is never compressed.
    const debug = sections.filter(b => /^\.debug_(?!gdb_scripts)/.test(field(b, "Name") ?? ""));
    const compressed = debug.length > 0 && debug.every(b => flagNames(b, "Flags").includes("SHF_COMPRESSED"));
    if (symtab !== expect.debugInfo.symtab) violations.push(`.symtab ${symtab ? "present" : "absent"}`);
    if (debug.length > 0 !== expect.debugInfo.debugSections)
      violations.push(`.debug_* ${debug.length > 0 ? "present" : "absent"}`);
    if (expect.debugInfo.debugSections && compressed !== expect.debugInfo.compressed)
      violations.push(
        `.debug_* ${compressed ? "compressed" : "uncompressed"}, expected ${expect.debugInfo.compressed ? "compressed" : "uncompressed"}`,
      );
    report("debug info", `${debug.length} debug sections`, violations, [
      symtab ? "symtab" : "no symtab",
      compressed ? "compressed" : "uncompressed",
    ]);
  }
}

/** Of the addresses in front of src/unmarked-code.ld's section that an arm64 executable keeps in data, exports or makes in a register. */
export function unmarkedBranchTargets(
  sections: Pick<SectionHeader, "name" | "type" | "flags" | "address" | "size">[],
  bytesOf: (index: number) => Buffer,
): { taken: number; unmarked: number[]; unguardedSections: string[] } {
  const [SHT_RELA, SHT_DYNSYM, SHT_RELR, SHF_ALLOC, SHF_EXECINSTR, R_AARCH64_RELATIVE] = [4, 11, 19, 2, 4, 1027];
  const marks = new Set([0xd503245f, 0xd503249f, 0xd50324df, 0xd503233f, 0xd503237f]); // bti c, j, jc, paciasp, pacibsp
  const end = sections.find(section => section.name === ".text.unmarked")?.address ?? 0;
  const code = sections.flatMap(({ flags, address }, index) =>
    flags & SHF_EXECINSTR && address < end ? [{ address, bytes: bytesOf(index) }] : [],
  );
  const start = Math.min(...code.map(section => section.address));
  const taken = new Set<number>();
  const unmarked = new Set<number>();
  const take = (address: number) => {
    // No instruction lies at the others: they come of text in the code that reads like an adr.
    if (address % 4 !== 0 || address < start || address >= end) return;
    const section = code.find(each => address >= each.address && address < each.address + each.bytes.length);
    if (section === undefined) return;
    taken.add(address);
    if (!marks.has(section.bytes.readUInt32LE(address - section.address))) unmarked.add(address);
  };
  const packsRelocations = sections.some(section => section.type === SHT_RELR);
  sections.forEach(({ name, type, flags, size }, index) => {
    if (type === SHT_DYNSYM || (type === SHT_RELA && flags & SHF_ALLOC)) {
      const entries = bytesOf(index);
      for (let at = 0; at < size; at += 24) {
        if (type === SHT_DYNSYM) take(Number(entries.readBigUInt64LE(at + 8)));
        else if (entries.readUInt32LE(at + 8) === R_AARCH64_RELATIVE) take(Number(entries.readBigUInt64LE(at + 16)));
      }
    } else if (packsRelocations && /^\.(t?data|got|(pre)?init_array|fini_array)/.test(name)) {
      // Packed relocations have their addends in place.
      const words = bytesOf(index);
      for (let at = 0; at + 8 <= size; at += 8) take(Number(words.readBigUInt64LE(at)));
    }
  });
  for (const { address, bytes } of code) {
    for (let at = 0; at + 4 <= bytes.length; at += 4) {
      const word = bytes.readUInt32LE(at);
      if ((word & 0x1f000000) !== 0x10000000) continue;
      const pc = address + at;
      const distance = (((word << 8) >> 13) << 2) | ((word >>> 29) & 3);
      if (!(word >>> 31)) {
        // adr. With no distance it asks where the program is.
        if (distance) take(pc + distance);
        continue;
      }
      const page = pc - (pc % 4096) + distance * 4096;
      if (page + 4096 <= start || page >= end) continue;
      // adrp, and its add. The scheduler may put other instructions in between.
      for (let next = at + 4; next + 4 <= Math.min(at + 48, bytes.length); next += 4) {
        const add = bytes.readUInt32LE(next);
        if ((add & 0xffc003e0) >>> 0 !== (0x91000000 | ((word & 31) << 5)) >>> 0) continue;
        take(page + ((add >>> 10) & 0xfff));
        break;
      }
    }
  }
  const unguardedSections = sections
    .filter(section => section.flags & SHF_EXECINSTR && section.address >= end)
    .map(section => section.name)
    .filter(name => ![".text.unmarked", ".init", ".fini", ".plt", ".iplt"].includes(name));
  return { taken: taken.size, unmarked: [...unmarked], unguardedSections };
}

// ───────────────────────────────────────────────────────────────────────────
// Mach-O
// ───────────────────────────────────────────────────────────────────────────

function verifyMachO(spec: VerifySpec): void {
  const { nm, readobj, objdump } = spec.tools;
  const { exe, expect } = spec;
  const priv = run(objdump, ["--macho", "--private-headers", exe]);

  // 1. exports (the export trie is what dyld resolves against)
  {
    const trie = run(objdump, ["--macho", "--exports-trie", exe]);
    const exported = [...trie.matchAll(/^0x[0-9A-Fa-f]+\s+(\S+)/gm)].map(m => m[1]!);
    const { exact, pat } = expectedExports(expect);
    // dyld's own entry points every executable exports.
    const builtin = new Set(["__mh_execute_header", "_main"]);
    const bad = exported.filter(s => !exact.has(s) && !pat.test(s) && !builtin.has(s));
    report(
      "exports",
      `${exported.length} exported symbols`,
      bad.map(s => `+ ${s} (not in the export list)`),
    );
  }

  const cmds = loadCommands(priv);

  // 2. dylibs + minos
  {
    const dylibs = cmds
      .filter(c => /^LC_(LOAD|LOAD_WEAK|REEXPORT|LOAD_UPWARD|LAZY_LOAD)_DYLIB$/.test(c.cmd))
      .map(c => c.text.match(/^\s+name (\S+) \(offset \d+\)$/m)?.[1] ?? "?");
    const uniq = [...new Set(dylibs)];
    const violations = libraryDifference(uniq, expect.neededLibs);
    const minos = priv.match(/^\s+minos ([0-9.]+)/m)?.[1];
    const sameVersion = (a: string | undefined, b: string) => a !== undefined && versionLeq(a, b) && versionLeq(b, a);
    if (expect.minOSVersion !== undefined && !sameVersion(minos, expect.minOSVersion))
      violations.push(`minos ${minos}, expected ${expect.minOSVersion}`);
    report("dynamic libraries", `${uniq.length} shared libraries`, violations, [
      ...uniq.map(s => s.replace(/^.*\//, "")),
      `minos ${minos}`,
    ]);
  }

  // 3. forbidden imports
  {
    const imported = run(nm, ["--undefined-only", "--format=just-symbols", "--no-demangle", exe])
      .split("\n")
      .filter(s => s.length > 0);
    // Mach-O spells every C-level symbol with one more leading underscore.
    const pat = globToRegExp(expect.forbiddenImports.map(p => `_${p}`));
    const bad = imported.filter(s => pat.test(s));
    report(
      "imports",
      `${imported.length} imported symbols`,
      bad.map(s => `+ ${s} (forbidden import)`),
    );
  }

  // 4. static initializers: __mod_init_func (pointers) or __init_offsets
  // (32-bit offsets from the __TEXT segment, the chained-fixups form).
  if (expect.staticInitializers !== undefined) {
    const secs = blocks(run(readobj, ["--sections", exe]), "Section");
    const names: string[] = [];
    const violations: string[] = [];
    const textBase = BigInt(
      loadCommands(priv)
        .find(c => c.cmd === "LC_SEGMENT_64" && /^\s+segname __TEXT$/m.test(c.text))
        ?.text.match(/^\s+vmaddr (0x[0-9a-f]+)/m)?.[1] ?? "0x100000000",
    );
    const syms = symbolTable(nm, exe);
    const allowed = globToRegExp(expect.staticInitializers.map(p => `_${p}`));
    for (const b of secs) {
      const name = field(b, "Name")?.replace(/ \(.*$/, "");
      if (name !== "__init_offsets" && name !== "__mod_init_func") continue;
      const size = Number(field(b, "Size"));
      const offset = Number(field(b, "Offset"));
      const raw = readAt(exe, offset, size);
      const ptrs: bigint[] = [];
      if (name === "__init_offsets")
        for (let i = 0; i + 4 <= size; i += 4) ptrs.push(textBase + BigInt(raw.readUInt32LE(i)));
      else for (let i = 0; i + 8 <= size; i += 8) ptrs.push(raw.readBigUInt64LE(i) & 0xfffffffffffn);
      for (const p of ptrs) {
        const sym = syms.lookup(p) ?? `0x${p.toString(16)}`;
        names.push(sym);
        if (!allowed.test(sym)) violations.push(`+ ${sym} (new static initializer)`);
      }
    }
    report("static initializers", `${names.length} static initializers`, violations, names);
  }

  if (expect.forbiddenSymbols !== undefined) {
    const { names } = symbolTable(nm, exe);
    report("symbols", `${names.length} defined symbols`, forbiddenSymbolViolations(names, expect.forbiddenSymbols));
  }

  // 5. hardening: header flags + segment protections
  if (expect.macho !== undefined) {
    const violations: string[] = [];
    const header = run(objdump, ["--macho", "--private-header", exe]);
    const flagLine = header.split("\n").find(l => /EXECUTE/.test(l)) ?? "";
    for (const f of expect.macho.flags)
      if (!new RegExp(`\\b${f}\\b`).test(flagLine)) violations.push(`MH_${f} not set`);
    const segs = cmds
      .filter(c => c.cmd === "LC_SEGMENT_64")
      .map(
        c =>
          [
            c.text.match(/^\s+segname (\S+)/m)?.[1] ?? "?",
            c.text.match(/^\s+maxprot ([rwx-]{3})/m)?.[1] ?? "?",
          ] as const,
      );
    const seen: string[] = [];
    for (const [segname, maxprot] of segs) {
      const want = expect.macho.segmentMaxProt[segname];
      seen.push(`${segname}=${maxprot}`);
      if (want !== undefined && want !== maxprot) violations.push(`${segname} maxprot ${maxprot}, expected ${want}`);
      if (/w/.test(maxprot) && /x/.test(maxprot)) violations.push(`${segname} is RWX`);
    }
    const props = [...flagLine.trim().split(/\s+/).slice(7), ...seen];
    report("hardening", `${props.length} hardening properties`, violations, props);
  }
}

// ───────────────────────────────────────────────────────────────────────────
// PE/COFF
// ───────────────────────────────────────────────────────────────────────────

function verifyPE(spec: VerifySpec): void {
  const { readobj } = spec.tools;
  const { exe, expect } = spec;

  // 1. exports
  {
    const text = run(readobj, ["--coff-exports", exe]);
    const exported = blocks(text, "Export")
      .map(b => field(b, "Name"))
      .filter((s): s is string => s !== undefined && s.length > 0);
    const { exact, pat } = expectedExports(expect);
    const bad = exported.filter(s => !exact.has(s) && !pat.test(s));
    report(
      "exports",
      `${exported.length} exported symbols`,
      bad.map(s => `+ ${s} (not in the export list)`),
    );
  }

  // 2 + 3. imports: DLL set, forbidden symbols
  {
    const text = run(readobj, ["--coff-imports", exe]);
    const imports = [...blocks(text, "Import"), ...blocks(text, "DelayImport")];
    const dlls = [...new Set(imports.map(b => field(b, "Name")!).filter(Boolean))];
    const violations = libraryDifference(dlls, expect.neededLibs, s => s.toLowerCase());
    report("dynamic libraries", `${dlls.length} shared libraries`, violations, [
      ...dlls,
      `${imports.length - blocks(text, "Import").length} delay-loaded`,
    ]);
    const syms = [...text.matchAll(/^\s+Symbol: (\S+) \(\d+\)/gm)].map(m => m[1]!);
    const pat = globToRegExp(expect.forbiddenImports);
    const bad = syms.filter(s => pat.test(s));
    report("imports", `${syms.length} imported symbols`, [
      ...bad.map(s => `+ ${s} (forbidden import)`),
      ...(expect.importedSymbols !== undefined ? setDifference(syms, expect.importedSymbols) : []),
    ]);
  }

  // 5. hardening + subsystem/OS version
  if (expect.pe !== undefined) {
    const hdr = run(readobj, ["--file-headers", exe]);
    const violations: string[] = [];
    const chars = flagNames(hdr, "Characteristics")
      .filter(n => n.startsWith("IMAGE_DLL_CHARACTERISTICS_"))
      .map(n => n.replace("IMAGE_DLL_CHARACTERISTICS_", ""));
    violations.push(...setDifference(chars, expect.pe.dllCharacteristics));
    const subsystem = field(hdr, "Subsystem")?.replace(/ \(.*$/, "");
    if (subsystem !== expect.pe.subsystem) violations.push(`subsystem ${subsystem}, expected ${expect.pe.subsystem}`);
    const ver = `${field(hdr, "MajorSubsystemVersion")}.${field(hdr, "MinorSubsystemVersion")}`;
    if (expect.minOSVersion !== undefined && ver !== expect.minOSVersion)
      violations.push(`subsystem version ${ver}, expected ${expect.minOSVersion}`);
    const props = [...chars, `subsystem ${ver}`];
    report("hardening", `${props.length} hardening properties`, violations, props);
  }

  // 6. weak references
  if (readAt(exe, readAt(exe, 0x3c, 4).readUInt32LE() + 4, 2).readUInt16LE() === 0xaa64 /* ARM64 */) {
    const { pointerLoads, fromCode } = arm64PointerLoads(readFileSync(exe));
    report(
      "weak references",
      `${pointerLoads} loads of an address`,
      pointerLoads > 0 ? fromCode : ["no code was found, so nothing can be said"],
    );
  }
}

/** Weak references to functions: every `adrp xN, page` with its `ldr xN, [xN, #offset]`, which is how LLVM reads an address out of a slot. */
export function arm64PointerLoads(image: Buffer): { pointerLoads: number; fromCode: string[] } {
  const header = image.readUInt32LE(0x3c);
  const imageBase = image.readBigUInt64LE(header + 48);
  const table = header + 24 + image.readUInt16LE(header + 20);
  const code = Array.from({ length: image.readUInt16LE(header + 6) }, (_, index) => table + index * 40)
    .filter(section => image.readUInt32LE(section + 36) & 0x20000000 /* IMAGE_SCN_MEM_EXECUTE */)
    .map(section => ({
      start: image.readUInt32LE(section + 12),
      size: Math.min(image.readUInt32LE(section + 8), image.readUInt32LE(section + 16)),
      offset: image.readUInt32LE(section + 20),
    }));
  // In the low bits a branch has its condition or offset, and a vector instruction a register of the other file.
  const writesFirst = (instruction: number, register: number) =>
    (instruction & 31) === register &&
    (instruction & 0x1c000000) !== 0x14000000 &&
    (instruction & 0x0c000000) !== 0x0c000000;
  // ldp, ldnp, ldpsw, ldxp, ldaxp. The other exclusive and ordered loads match too, and have 31 there.
  const writesSecond = (instruction: number, register: number) =>
    (instruction & 0x1e400000) === 0x08400000 && ((instruction >>> 10) & 31) === register;
  const writes = (instruction: number, register: number) =>
    writesFirst(instruction, register) || writesSecond(instruction, register);
  const address = (rva: number) => `0x${(imageBase + BigInt(rva)).toString(16)}`;
  let pointerLoads = 0;
  const fromCode: string[] = [];
  for (const { start, size, offset } of code) {
    for (let at = 0; at + 8 <= size; at += 4) {
      const adrp = image.readUInt32LE(offset + at);
      if ((adrp & 0x9f000000) >>> 0 !== 0x90000000) continue;
      const register = adrp & 31;
      // The scheduler may put other instructions in between.
      let next = at + 4;
      while (next < at + 128 && next + 8 <= size && !writes(image.readUInt32LE(offset + next), register)) next += 4;
      const ldr = image.readUInt32LE(offset + next);
      if ((ldr & 0xffc003ff) >>> 0 !== (0xf9400000 | (register << 5) | register) >>> 0) continue;
      pointerLoads++;
      const pages = (((adrp << 8) >> 13) << 2) | ((adrp >>> 29) & 3);
      const target = start + at - ((start + at) % 4096) + pages * 4096 + ((ldr >>> 10) & 0xfff) * 8;
      if (code.some(section => target >= section.start && target < section.start + section.size))
        fromCode.push(`${address(start + next)} loads from ${address(target)}`);
    }
  }
  return { pointerLoads, fromCode };
}

// ───────────────────────────────────────────────────────────────────────────
// duplicates: strong external definitions across the link inputs
// ───────────────────────────────────────────────────────────────────────────

/** Windows' command line tops out at 32K characters; keep each nm invocation well inside it. */
const NM_ARGV_BUDGET = 16_000;

/** Run `tool args... <inputs>` over all inputs, chunked to stay under the argv limit. */
function* chunkedRun(tool: string, args: string[], inputs: string[]): Generator<{ stdout: string; stderr: string }> {
  for (let start = 0; start < inputs.length;) {
    let end = start;
    let length = 0;
    do {
      length += inputs[end]!.length + 1;
      end++;
    } while (end < inputs.length && length + inputs[end]!.length < NM_ARGV_BUDGET);
    const r = spawnSync(tool, [...args, ...inputs.slice(start, end)], { encoding: "utf8", maxBuffer: 1 << 30 });
    if (r.error) throw new BuildError(`duplicates: failed to run ${tool}`, { cause: r.error });
    if (r.signal) throw new BuildError(`duplicates: ${tool} died with ${r.signal}\n${r.stderr}`);
    // A non-zero exit means some input could not be read; the caller turns
    // the stderr lines into per-file diagnostics rather than dropping them.
    yield { stdout: r.stdout, stderr: r.status === 0 ? "" : r.stderr || `${tool} exited ${r.status}` };
    start = end;
  }
}

/** `llvm-nm: error: <file>: <why>` lines → readable one-liners. */
function toolErrors(stderr: string): string[] {
  return stderr
    .split("\n")
    .map(l => l.trim())
    .filter(l => l.length > 0 && !/^\s*$/.test(l))
    .map(l => l.replace(/^.*?(?:error|warning): /, ""));
}

interface Definition {
  obj: string;
  name: string;
  size: string;
  /** Weak, common or COMDAT: the linker folds duplicates by design. */
  foldable: boolean;
}

/**
 * COFF objects: llvm-nm shows a COMDAT definition (every inline function,
 * template instantiation and vftable) exactly like a strong one, so their
 * symbol tables are read here. Returns the strong definitions, the objects
 * that were read (nm's lines for those are ignored), and the inputs that
 * hold something else, which are left to nm.
 */
export function coffDefinitions(
  inputs: string[],
  errors: string[],
): { defs: Definition[]; objects: Set<string>; others: string[] } {
  const defs: Definition[] = [];
  const objects = new Set<string>();
  const others: string[] = [];
  for (const input of inputs) {
    let fd: number | undefined;
    try {
      const members = [...readArchive(input)].flatMap(([name, list]) => list.map(member => ({ name, ...member })));
      fd = openSync(input, "r");
      let allRead = true;
      for (const { name, offset, size } of members.length > 0
        ? members
        : [{ name: undefined, offset: 0, size: fstatSync(fd).size }]) {
        const obj = name === undefined ? input : `${input}:${name}`; // nm -A's spelling
        // Import stubs, and the descriptor objects an import library names
        // after its DLL (rustc bundles both for raw-dylib links), are
        // import-table glue, not definitions; two crates importing the same
        // DLL legitimately repeat them.
        const isImport = /\.(dll|exe)$/i.test(name ?? "") || isImportStub(fd, offset);
        const object = isImport ? undefined : CoffObject.open(fd, offset, size);
        if (!isImport && object === undefined) {
          allRead = false;
          continue;
        }
        objects.add(obj);
        object?.symbolClass.forEach((storage, symbol) => {
          const section = object.sections[object.symbolSection[symbol]! - 1];
          if (storage !== IMAGE_SYM_CLASS_EXTERNAL || section === undefined) return;
          if (section.selection !== 0 && section.selection !== IMAGE_COMDAT_SELECT_NODUPLICATES) return;
          defs.push({ obj, name: object.nameOf(symbol), size: "", foldable: false });
        });
      }
      if (!allRead) others.push(input);
    } catch (error) {
      errors.push(`${input}: ${(error as Error).message}`);
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
  return { defs, objects, others };
}

/** IMPORT_OBJECT_HEADER: the two signatures that /bigobj objects start with too, and version 0. */
function isImportStub(fd: number, offset: number): boolean {
  const header = Buffer.alloc(6);
  readSync(fd, header, 0, header.length, offset);
  return header.equals(Buffer.from([0, 0, 0xff, 0xff, 0, 0]));
}

/** What arm64PointerLoads cannot tell from a load of the variable's value. From the output of `llvm-nm -A -m`. */
export function weakReferencesToVariables(outputs: string[]): string[] {
  const matches = (pattern: RegExp) => outputs.flatMap(output => [...output.matchAll(pattern)]);
  const variables = new Set(matches(/ \(LTO,(?:RO)?DATA\) .* (\S+)$/gm).map(([, name]) => name));
  return matches(/^(.*): +\(undefined\) weak external (\S+)$/gm)
    .filter(([, , name]) => variables.has(name))
    .map(([, obj, name]) => `${name} in ${obj}`);
}

function verifyDuplicates(nm: string, rspfile: string, reportPath: string, windowsArch: string | undefined): number {
  const windowsArm64 = windowsArch === "aarch64";
  // .res (compiled Windows resources) is a link input with no symbols and
  // no object format nm reads; everything else on the line must scan.
  const inputs = readFileSync(rspfile, "utf8")
    .split("\n")
    .map(l => unquote(l.trim()))
    .filter(l => l.length > 0 && !l.endsWith(".res"));
  assert(inputs.length > 0, `duplicates: ${rspfile} lists no inputs`);
  const defs: Definition[] = [];
  // A Windows target: COFF members are read above;
  // for the LTO bitcode members nm's Darwin form is right except for MS-ABI
  // vftables/vbtables/RTTI descriptors (??_7 ??_8 ??_R): COMDAT by ABI, but
  // with RTTI on clang models the vftable as an external *alias* into that
  // COMDAT, which nm reports as a plain external definition.
  const errors: string[] = []; // inputs a tool could not read — reported, never skipped silently
  const coff = windowsArch !== undefined ? coffDefinitions(inputs, errors) : undefined;
  for (const d of coff?.defs ?? []) defs.push(d); // not push(...): more entries than an argument list holds
  const msAbiComdat = (name: string): boolean => coff !== undefined && /^\?\?_[78R]/.test(name);
  // -A: prefix each line with the object (archive:member for archives).
  // -S: print size. --extern-only --defined-only: what can collide.
  // -m: Mach-O and LTO bitcode objects print the Darwin form, which is the
  // only one that says whether a definition is weak ("weak external"); ELF
  // objects ignore it and print the BSD form, whose type letter (W/V/C)
  // carries the same bit.
  const outputs: string[] = [];
  for (const { stdout: out, stderr } of chunkedRun(
    nm,
    ["-A", "-S", "-m", "--extern-only", ...(windowsArm64 ? [] : ["--defined-only"]), "--no-demangle"],
    coff?.others ?? inputs,
  )) {
    if (windowsArm64) outputs.push(out);
    errors.push(...toolErrors(stderr).filter(e => !/no symbols$/.test(e)));
    for (const line of out.split("\n")) {
      // Darwin form: `<obj>: <value> (<segment>,<section>) [weak] [private] external [<attrs>] <name>`
      const d = line.match(
        /^(.*): +[-0-9a-fA-F]+ (\([^)]*\)(?: \([^)]*\))*) ((?:weak )?)(?:private )?external (?:\[[^\]]*\] )?(\S+)\s*$/,
      );
      if (d) {
        const name = d[4]!;
        defs.push({
          obj: d[1]!,
          name,
          size: "",
          foldable: d[3] !== "" || d[2]!.startsWith("(common)") || msAbiComdat(name),
        });
        continue;
      }
      // BSD form: `<obj>: <value> [<size>] <type> <name>`; value/size are hex, or dashes for bitcode.
      const b = line.match(/^(.*): +[-0-9a-fA-F]* *([-0-9a-fA-F]*) +([A-Za-z]) (\S+)\s*$/);
      if (!b) continue;
      const [obj, type] = [b[1]!, b[3]!];
      if (coff?.objects.has(obj) || !/[TDBRSGWVC]/.test(type)) continue;
      defs.push({ obj, name: b[4]!, size: b[2]!.replace(/^-+$/, ""), foldable: "WVC".includes(type) });
    }
  }

  const strong = new Map<string, string[]>();
  const weakSizes = new Map<string, Map<string, string>>();
  for (const { obj, name, size, foldable } of defs) {
    if (foldable) {
      let sizes = weakSizes.get(name);
      if (sizes === undefined) weakSizes.set(name, (sizes = new Map()));
      if (size !== "" && !sizes.has(size)) sizes.set(size, obj);
    } else {
      const objs = strong.get(name);
      if (objs === undefined) strong.set(name, [obj]);
      else objs.push(obj);
    }
  }
  const dups = [...strong].filter(([, objs]) => objs.length > 1);
  const odr = [...weakSizes].filter(([, sizes]) => sizes.size > 1);
  const lines: string[] = [];
  lines.push(`# strong external symbols defined in more than one link input (${dups.length})`);
  for (const [name, objs] of dups) lines.push(name, ...objs.map(o => `    ${o}`));
  lines.push("", `# weak definitions whose size differs between objects (${odr.length}) — informational`);
  for (const [name, sizes] of odr) lines.push(name, ...[...sizes].map(([sz, o]) => `    size 0x${sz} in ${o}`));
  writeFileSync(reportPath, lines.join("\n") + "\n");
  if (errors.length > 0) {
    console.log(`${errors.length} link inputs could not be scanned:`);
    for (const e of errors.slice(0, 20)) console.log(`  ${e}`);
    if (errors.length > 20) console.log(`  … ${errors.length - 20} more`);
    return 1;
  }
  console.log(
    `${dups.length} duplicate strong symbols${dups.length ? ` among ${strong.size} across ${inputs.length} inputs` : ""}`,
  );
  for (const [name, objs] of dups.slice(0, 50)) console.log(`  ${name}\n${objs.map(o => `      ${o}`).join("\n")}`);
  if (dups.length > 50) console.log(`  … ${dups.length - 50} more in ${reportPath}`);
  if (dups.length > 0)
    console.log(`  full report (and ${odr.length} weak definitions with differing sizes): ${reportPath}`);
  const weak = weakReferencesToVariables(outputs);
  if (windowsArm64) console.log(`${weak.length} weak references to variables`);
  for (const line of weak.length > 0 ? [...weak, ...GUIDANCE["weak references"]] : []) console.log(`  ${line}`);
  return dups.length + weak.length > 0 ? 1 : 0;
}

// ───────────────────────────────────────────────────────────────────────────

/**
 * `--warn-only` (first argument): the same scan and the same report, but a
 * finding does not fail the step. bun.ts passes it for every local (non-CI)
 * build and for ASan and debug builds in CI (see binaryChecksWarnOnly there);
 * release builds in CI fail on a finding.
 */
function main(argv: string[]): number {
  if (argv[0] !== "--warn-only") return scan(argv);
  const status = scan(argv.slice(1));
  if (status !== 1) return status;
  console.log("warning: findings above do not fail this build (local, ASan or debug); they fail release builds in CI.");
  return 0;
}

function scan(argv: string[]): number {
  const [mode, ...args] = argv;
  if (mode === "binary") {
    const [specPath] = args;
    assert(specPath !== undefined, "binary: missing <spec.json>");
    const spec = JSON.parse(readFileSync(specPath, "utf8")) as VerifySpec;
    if (spec.expect.format === "elf") verifyElf(spec);
    else if (spec.expect.format === "macho") verifyMachO(spec);
    else verifyPE(spec);
    if (spec.expect.requiredStrings?.length) {
      const file = readFileSync(spec.exe);
      report(
        "strings",
        `${spec.expect.requiredStrings.length} required strings`,
        spec.expect.requiredStrings.filter(s => !file.includes(s)).map(s => `- ${JSON.stringify(s)} (required string)`),
      );
    }
    if (spec.expect.maxFileSize !== undefined) {
      const { size } = statSync(spec.exe);
      report(
        "size",
        `${size} bytes`,
        size > spec.expect.maxFileSize ? [`${size} bytes, expected at most ${spec.expect.maxFileSize}`] : [],
      );
    }
    let failed = 0;
    for (const r of results) {
      console.log(
        `${r.summary}${r.violations.length ? ` — ${r.name}: ${r.violations.length} violation(s)` : ""} (${formatMs(r.ms)})`,
      );
      if (r.violations.length > 0) {
        failed++;
        if (r.details.length > 0) console.log(`    found: ${r.details.join(", ")}`);
        for (const v of r.violations) console.log(`    ${v}`);
        for (const line of GUIDANCE[r.name]) console.log(`  ${line}`);
      }
    }
    if (failed > 0)
      console.log(
        `${failed} check(s) failed. Expectations: scripts/build/binary-expectations.ts (read the note on each list before extending it).`,
      );
    return failed > 0 ? 1 : 0;
  }
  if (mode === "duplicates") {
    // duplicates <nm> <rspfile> <report> [<arch>, for a Windows target]
    const [nm, rspfile, reportPath, windowsArch] = args;
    assert(
      nm !== undefined && rspfile !== undefined && reportPath !== undefined,
      "duplicates: missing <nm> <rspfile> <report>",
    );
    return verifyDuplicates(nm, rspfile, reportPath, windowsArch);
  }
  console.error("usage: verify-binary.ts binary <spec.json> | duplicates <nm> <rspfile> <report> [windows arch]");
  return 2;
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (err) {
    console.error(err instanceof BuildError ? err.format() : err);
    // A scan that could not run is a finding like any other.
    process.exit(process.argv[2] === "--warn-only" ? 0 : 1);
  }
}
