// bun build.ts <mode or "all"> [target...]; see README.md.
import { $, Glob } from "bun";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import { basename, join } from "node:path";
import type { Config } from "../build/config.ts";
import { extraFlagsFor } from "../build/flags.ts";
import { fuzzed, libraries, out, replayed, root } from "./modes.ts";
import * as patches from "./patches.ts";

interface Part {
  clang?: string[];
  rustc?: string[];
  link?: string[];
  /** For the code under test and the targets, but not for what they share: models and generators would get slow. */
  tested?: string[];
  llvm?: string[];
  patches?: patches.Patches[];
}

const sanitizer = (name: string, more: Part = {}): Part => ({
  ...more,
  clang: [`-fsanitize=${name}`, ...(more.clang ?? [])],
  rustc: [`-Zsanitizer=${name}`, ...(more.rustc ?? [])],
  link: [`-fsanitize=${name}`],
});
const partsOf = (has: (part: string) => boolean): Record<string, Part> => ({
  checked: {},
  release: {},
  plain: { rustc: ["--cfg=unguided"] },
  cmp: { llvm: ["-sanitizer-coverage-trace-compares"], rustc: ["-Zub-checks=yes"] },
  guard: { rustc: ["--cfg=guard_pages"] },
  asan: sanitizer("address", {
    // Garbage may overflow.
    clang: has("race")
      ? []
      : ["-fsanitize=undefined", "-fno-sanitize=alignment,function,vptr", "-fno-sanitize-recover=all"],
  }),
  msan: sanitizer("memory", {
    clang: ["-fsanitize-memory-track-origins"],
    rustc: ["-Zsanitizer-memory-track-origins", "--cfg=memory_sanitizer"],
    patches: patches.msan,
  }),
  tsan: sanitizer("thread", { rustc: ["--cfg=thread_sanitizer"] }),
  race: {
    rustc: ["--cfg=racing_loads"],
    llvm: has("asan")
      ? ["-asan-instrumentation-with-call-threshold=0", "-asan-memory-access-callback-prefix=race_"]
      : ["-sanitizer-coverage-trace-loads"],
    patches: patches.race,
  },
  coverage: {
    clang: ["-fprofile-instr-generate", "-fcoverage-mapping"],
    tested: ["-Cinstrument-coverage", "-Zno-profiler-runtime", "-Zcoverage-options=branch"],
    link: ["-fprofile-instr-generate"],
  },
  lto: { clang: ["-flto=thin", "-fno-split-lto-unit"], rustc: ["-Clinker-plugin-lto", "-Ccodegen-units=1"] },
  arm64: {},
  m1: {},
  roundtrip: { rustc: ["--cfg=round_trips"], patches: patches.roundtrip },
  asm: { rustc: ["--cfg=counted_assembly"], patches: patches.asm },
  gaps: { patches: patches.gaps },
  weak: { patches: patches.weak },
  chance: { patches: patches.chance },
  small: { patches: patches.small },
});
const tested = ["brotli", "deflate", "highway", "zlib", "zstd", "zstd_decoder", "zstd_encoder"];
/** They pass numbers that only get past the wrappers without overflow checks. */
const wrapping = ["deflate_kernels", "inflate_kernels"];
/** To them, a panic is no failure. */
const unwinding = ["brotli_kernels", "unbrotli_kernels"];

const here = "scripts/fuzz-compression";
const scan = (pattern: string, cwd = root) => [...new Glob(pattern).scanSync({ cwd, onlyFiles: false })].sort();
const read = (file: string) => readFileSync(join(root, file), "utf8");

function patched(all: Iterable<patches.Patches>, texts: Map<string, string>) {
  for (const [files, list] of [...all].flatMap(it => Object.entries(it))) {
    for (const [from, to] of list) {
      let count = 0;
      for (const file of scan(files)) {
        const text = texts.get(file) ?? read(file);
        const here = typeof from === "string" ? text.split(from).length - 1 : Number(text.search(from) >= 0);
        if (here) texts.set(file, text.replace(from, to as string));
        count += here;
      }
      if (!count || (count > 1 && typeof from === "string")) throw new Error(`${files} has ${count} of ${from}`);
    }
  }
  return texts;
}

/** Links to the repository, but for `texts`. What is unchanged keeps its time, which Cargo goes by. */
function overlay(tree: string, texts: Map<string, string>, directory = "") {
  mkdirSync(join(tree, directory), { recursive: true });
  const inside = [...texts.keys()].filter(it => it.startsWith(directory)).map(it => it.slice(directory.length));
  const own = new Set(inside.map(it => it.split("/")[0]));
  const names = own.union(new Set(readdirSync(join(root, directory))));
  for (const name of names.union(new Set(readdirSync(join(tree, directory))))) {
    const [path, text] = [join(tree, directory, name), texts.get(directory + name)];
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(path);
    else if (!own.has(name)) rmSync(path, { recursive: true, force: true });
    if (!own.has(name)) names.has(name) && symlinkSync(join(root, directory, name), path);
    else if (text === undefined) overlay(tree, texts, `${directory}${name}/`);
    else if (!existsSync(path) || readFileSync(path, "utf8") !== text) writeFileSync(path, text);
  }
}

/** File offsets, for src/older_cpu.rs. */
async function findCpuid(file: string) {
  const sections = await $`llvm-readelf -S --wide ${file}`.text();
  const [, address, offset] = sections.match(/ \.text +PROGBITS +(\w+) (\w+)/)!.map(it => parseInt(it, 16));
  const found: number[] = [];
  let isWanted = false;
  for await (const line of $`llvm-objdump -d -j .text --no-show-raw-insn ${file} | grep -E '>:$|\scpuid$'`.lines()) {
    if (line.endsWith(">:")) isWanted = !/fuzz_answer_cpuid|__sanitizer|[amt]san|__cpu_indicator/.test(line);
    else if (line && isWanted) found.push(parseInt(line, 16) - address + offset);
  }
  return found;
}

async function build(mode: string, targets: string[]) {
  const has = (part: string) => mode.split("-").includes(part);
  const parts = mode.split("-").map(it => partsOf(has)[it]);
  if (parts.includes(undefined!)) throw new Error(`The parts of a mode are ${Object.keys(partsOf(has)).join(", ")}`);
  if (has("plain") && (has("cmp") || (has("race") && !has("asan")))) throw new Error("plain has no hooks for that");
  if (has("gaps") && !has("asan") && !has("msan")) throw new Error("gaps needs asan or msan");
  if (has("m1") && !has("arm64")) throw new Error("m1 needs arm64");
  const flags = <K extends keyof Part>(key: K) => parts.flatMap(it => (it[key] ?? []) as never) as NonNullable<Part[K]>;
  const [isArm64, isGuided, isChecked] = [has("arm64"), !has("plain"), !has("plain") && !has("release")];
  const triple = isArm64 ? "aarch64-unknown-linux-gnu" : "x86_64-unknown-linux-gnu";
  const [forClang, forRust] = has("m1")
    ? ["-mcpu=apple-m1", "-Ctarget-cpu=apple-m1"]
    : isArm64
      ? ["-march=armv8-a+crc", "-Ctarget-feature=+crc"]
      : ["-march=nehalem", "-Ctarget-cpu=nehalem"];
  const cpu = [`--target=${triple}`, forClang];
  const [darwin, lto] = [has("m1"), has("lto")];
  const config = { linux: !darwin, darwin, x64: !isArm64, arm64: isArm64, release: true, lto, rustLto: lto } as Config;
  if (!existsSync(join(libraries, triple, "libzstrict.a"))) throw new Error("Run libraries.ts first");

  const [built, tree] = [join(out, mode), join(out, mode, "tree")];
  // What was a copy stays one: Cargo would take the original for older than what it has built.
  const old = existsSync(tree) ? (await $`find . -type f -printf '%P\n'`.cwd(tree).text()).match(/.+/g)! : [];
  const copied = [...scan(`${here}/src/bin/*.rs`), ...old.filter(it => existsSync(join(root, it)))];
  const copies = new Map(copied.map(it => [it, read(it)]));
  overlay(tree, patched(new Set(flags("patches")), copies.set(`${here}/Cargo.lock`, read("Cargo.lock"))));

  const clangFlags = [
    ...cpu,
    ...(isChecked ? ["-O2", "-DHWY_IS_DEBUG_BUILD=1"] : ["-O3"]),
    ...(isGuided ? ["-fsanitize=fuzzer-no-link,array-bounds", "-fsanitize-trap=array-bounds"] : []),
    ...(isGuided ? ["-fno-sanitize-coverage=trace-cmp"] : []),
    ...flags("clang"),
    ...flags("llvm").flatMap(it => ["-mllvm", it]),
    ..."-std=gnu++23 -g1 -w -DNDEBUG -fno-exceptions -fno-rtti -fno-omit-frame-pointer -fconstexpr-steps=6000000".split(
      " ",
    ),
    ...["-DHWY_STATIC_DEFINE", "-DHWY_DISABLED_TARGETS=HWY_ALL_SVE-HWY_SVE2_128"],
    ...[`-I${tree}/vendor/highway`, `-I${tree}/src/jsc/bindings`],
  ];
  const sources = [
    ...scan("src/jsc/bindings/highway_{zlib,zstd,brotli,checksums,deflate,inflate}*.cpp"),
    ...["abort", "targets", "per_target"].map(it => `vendor/highway/hwy/${it}.cc`),
  ];
  const headers = read("src/jsc/bindings/highway_dispatch.h") + read("scripts/build/deps/highway.ts");
  const objects = await Promise.all(
    sources.map(async source => {
      const all = [...clangFlags, ...extraFlagsFor(config, source)];
      // Another name also makes Cargo link again.
      const hash = Bun.hash(all + headers + readFileSync(join(tree, source), "utf8")).toString(36);
      const object = join(built, `${basename(source)}.${hash}.o`);
      if (!existsSync(object)) await $`clang++ ${all} -c ${join(tree, source)} -o ${object}`;
      return object;
    }),
  );
  for (const it of scan("*.o", built)) if (!objects.includes(join(built, it))) rmSync(join(built, it));

  const archives = scan(`${triple}/*.a`, libraries).map(it => readFileSync(join(libraries, it)));
  const link = [
    ...objects,
    ...cpu,
    ...flags("link"),
    `-L${join(libraries, triple)}`,
    `-Wl,--defsym=fuzz_libraries=${Bun.hash(Buffer.concat(archives))}`,
    isArm64 ? "-lFuzzer" : "-fsanitize=fuzzer",
    ..."-lz -lzstrict -lzstd -lbrotli -lstdc++ -fuse-ld=lld -Wl,--gc-sections".split(" "),
  ];
  const guidance = ["level=4", "inline-8bit-counters", "pc-table"].map(it => `-Cllvm-args=-sanitizer-coverage-${it}`);
  const testedFlags = [
    ...(isGuided ? ["-Cpasses=sancov-module", ...guidance] : []),
    "--cap-lints=allow",
    ...flags("tested"),
    ...flags("llvm").map(it => `-Cllvm-args=${it}`),
  ];
  const rustFlags = [
    forRust,
    ..."-Zub-checks=no -Zexternal-clangrt -Cforce-frame-pointers=yes -Clinker=clang++ -Cdefault-linker-libraries".split(
      " ",
    ),
    ...flags("rustc"),
  ];
  const env = { BUN_CODEGEN_DIR: join(root, "build/debug/codegen"), ...process.env, RUSTFLAGS: rustFlags.join(" ") };

  for (const target of targets) {
    const profile = isChecked && !wrapping.includes(target) ? "checked" : "release";
    const settings = [
      `panic="${unwinding.includes(target) ? "unwind" : "abort"}"`,
      ...tested.map(it => `package.bun_${it}.rustflags=${JSON.stringify(testedFlags)}`),
    ].map(it => `--config=profile.${profile}.${it}`);
    await $`cargo rustc -q --bin ${target} --profile ${profile} --target ${triple} --target-dir ${built}/cargo -Zbuild-std=std,panic_abort -Zprofile-rustflags ${settings} -- ${testedFlags} ${link.map(it => `-Clink-arg=${it}`)}`
      .cwd(join(tree, here))
      .env(env);
    const linked = join(built, "cargo", triple, profile, target);
    const bytes = readFileSync(linked);
    if (!isArm64) for (const offset of await findCpuid(linked)) bytes.set([0xcc, 6], offset);
    // It may be running.
    writeFileSync(join(built, "new"), bytes, { mode: 0o755 });
    renameSync(join(built, "new"), join(built, target));
    console.log(join(built, target));
  }
}

const [mode = "", ...wanted] = process.argv.slice(2);
const usual = { ...fuzzed, ...replayed };
if (mode !== "all") await build(mode, wanted.length ? wanted : (usual[mode] ?? fuzzed.checked));
else {
  const queue = Object.entries(usual).values();
  const work = async () => {
    for (const [mode, targets] of queue) {
      const both = targets.filter(it => !wanted.length || wanted.includes(it));
      if (both.length) await build(mode, both);
      rmSync(join(out, mode, "cargo"), { recursive: true, force: true });
    }
  };
  await Promise.all(Array.from({ length: Math.ceil(availableParallelism() / 2) }, work));
}
