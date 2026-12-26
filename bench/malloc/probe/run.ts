import { $ } from "bun";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { cpus, release, tmpdir } from "node:os";
import { join, resolve } from "node:path";
const win = process.platform === "win32";
const mac = process.platform === "darwin";
const repo = resolve(import.meta.dir, "../../..");
const out = mkdtempSync(join(tmpdir(), "malloc-probe-"));
process.on("exit", () => rmSync(out, { recursive: true, force: true }));
console.log("PROBE", release(), cpus()[0].model, cpus().length);
const env = { ...process.env, RUSTC_BOOTSTRAP: "1" };
if (mac && !Bun.which("cargo")) {
  Object.assign(env, { PATH: `${out}/rust/bin:${env.PATH}`, CARGO_HOME: `${out}/rust`, RUSTUP_HOME: `${out}/rust` });
  await $`curl -fsSO https://static.rust-lang.org/rustup/archive/1.28.2/aarch64-apple-darwin/rustup-init && echo "20ef5516c31b1ac2290084199ba77dbbcaa1406c45c1d978ca68558ef5964ef5  rustup-init" | shasum -a 256 -c && chmod +x rustup-init && ./rustup-init -qy --no-modify-path --profile minimal --default-toolchain nightly-2026-11-14`
    .cwd(out)
    .env(env)
    .quiet();
}
$.env(env);
await $`cargo -V`.cwd(out).nothrow();
const flags = mac ? ["-isysroot", (await $`xcrun --show-sdk-path`.text()).trim()] : [];
const libs = win ? ["ntdll", "advapi32", "ws2_32", "userenv", "dbghelp", "synchronization"].map(it => `-l${it}`) : [];

if (win) await $`clang -O2 -w ${import.meta.dir}/win32.c -o probe.exe && ./probe.exe`.cwd(out).nothrow();
let source = await Bun.file(`${repo}/bench/malloc/workloads.cpp`).text();
source = source
  .replace("struct Heap;", "struct Heap; void* rust_malloc(size_t); void* rust_heap_malloc(Heap*, size_t);")
  .replace(
    `{ "pair-16"`,
    `{ "rust-pair", [] { for (int i = 0; i < 60000000; i++) mi_free(touch(rust_malloc(16))); } },
     { "rust-heap", [] { for (int r = 0; r < 2000; r++) { Heap* h = mi_heap_new(); for (int i = 0; i < 20000; i++) touch(rust_heap_malloc(h, 32)); mi_heap_destroy(h); } } },
     { "pair-16"`,
  );
if (win || mac) {
  source = source.replace(
    /static long status[^]*?\n}/,
    mac
      ? `#include <mach/mach.h>
         static long status(const char* f) { task_vm_info_data_t i; mach_msg_type_number_t c = TASK_VM_INFO_COUNT; task_info(mach_task_self(), TASK_VM_INFO, (task_info_t)&i, &c); return (f[2] == 'H' ? i.ledger_phys_footprint_peak : i.phys_footprint) / 1024; }`
      : `extern "C" int K32GetProcessMemoryInfo(intptr_t, size_t*, int);
         static size_t info(int i) { size_t c[9]; K32GetProcessMemoryInfo(-1, c, 72); return c[i]; }
         static long status(const char* f) { return info(f[2] == 'H' ? 1 : 2) / 1024; }
         struct rusage { long ru_minflt; }; enum { RUSAGE_SELF };
         static void getrusage(int, rusage* u) { u->ru_minflt = info(0) >> 32; }`,
  );
}
if (win) source = source.replace("#include <sys/resource.h>", "");
await Bun.write(`${out}/w.cpp`, source);
await $`clang++ -O3 -w -falign-functions=64 -std=c++20 ${flags} -c w.cpp -o w.o`.cwd(out);

const variants = ["main", "new", ...(await Bun.file(`${import.meta.dir}/variants.json`).json())[process.platform]];
for (const name of variants) {
  const dir = join(out, name);
  cpSync(`${repo}/src/malloc`, `${dir}/src/malloc`, { recursive: true });
  if (name !== "new") await $`git apply --ignore-whitespace ${import.meta.dir}/${name}.txt`.cwd(dir);
  await Bun.write(
    `${dir}/src/malloc/Cargo.toml`,
    `package = { name = "bun_malloc", edition = "2024" }
lib = { path = "lib.rs", doctest = false }
target.'cfg(unix)'.dependencies.libc = "=0.2.186"`,
  );
  await Bun.write(
    `${dir}/Cargo.toml`,
    `workspace = {}
package = { name = "linked", edition = "2024" }
lib = { path = "lib.rs", crate-type = ["staticlib"] }
dependencies.bun_malloc.path = "src/malloc"
profile.dev = { opt-level = 1, debug = false }
profile.release = { panic = "abort", codegen-units = 1, lto = true }`,
  );
  await Bun.write(
    `${dir}/lib.rs`,
    `pub use bun_malloc::*;
#[unsafe(no_mangle)] extern "C" fn rust_malloc(n: usize) -> *mut core::ffi::c_void { patient::mi_malloc_auto_align(n, 8) }
#[unsafe(no_mangle)] extern "C" fn rust_heap_malloc(h: &'static Heap, n: usize) -> *mut core::ffi::c_void { patient::mi_heap_malloc_auto_align(h, n, 8) }`,
  );
  const RUSTFLAGS = [
    "-Awarnings -Cllvm-args=-align-all-functions=6 -Cforce-frame-pointers=yes",
    process.arch === "x64" ? "-Ctarget-cpu=nehalem" : "",
    win ? "-Ctarget-feature=+crt-static" : "",
    win && name !== "main" ? "-Ztls-model=local-exec" : "",
  ].join(" ");
  await $`cargo build --release -q`.cwd(dir).env({ ...env, RUSTFLAGS });
  const lib = `${dir}/target/release/${win ? "linked.lib" : "liblinked.a"}`;
  await $`clang++ ${flags} w.o ${lib} ${libs} -o ${name}.exe`.cwd(out);
}

for (const [name, cfg] of [
  ["main", ""],
  ["new", ""],
  ["new", "--cfg=bun_debug"],
]) {
  const { stdout, stderr } = await $`cargo test -q --no-fail-fast -p bun_malloc`
    .cwd(join(out, name))
    .env({ ...env, RUSTFLAGS: `-Awarnings ${cfg}` })
    .quiet()
    .nothrow();
  const lines = `${stdout}${stderr}`.split("\n");
  const shown = lines.filter(
    (it, i) => /^test result: \w+\. [1-9]|panicked|^error|signal/.test(it) || /panicked/.test(lines[i - 1] ?? ""),
  );
  console.log(`tests of ${name} ${cfg}\n${shown.map(it => it.replace(/Output .* stderr:/, "").slice(0, 400)).join("\n")}`);
}

if (mac) {
  await $`clang -w ${flags} ${import.meta.dir}/fork.c -o fork.exe && ./fork.exe`.cwd(out);
  await $`clang -w ${flags} -shared ${import.meta.dir}/crash.c -o crash.dylib`.cwd(out);
  for (const name of ["main", "new"]) {
    const messages = await $`cargo test -q --no-run --message-format=json -p bun_malloc --test allocator`
      .cwd(join(out, name))
      .env({ ...env, RUSTFLAGS: "-Awarnings" })
      .text();
    const executable = /"executable":"([^"]+)"/.exec(messages)![1];
    const outcomes: Record<string, number> = {};
    const end = Date.now() + 40000;
    for (let run = 0; run < 40 && Date.now() < end; run++) {
      const { exitCode, signalCode, stderr } = Bun.spawnSync(
        [executable, "a_forked_child_can_use_what_other", "--nocapture", "--include-ignored"],
        { env: { ...env, DYLD_INSERT_LIBRARIES: `${out}/crash.dylib` }, timeout: 15000, killSignal: "SIGKILL" },
      );
      const outcome = signalCode ?? `exit ${exitCode}`;
      outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
      if (exitCode && outcomes[outcome] < 3) console.log(`${stderr}`.slice(0, 600));
    }
    console.log(`fork test of ${name} with other threads suspended: ${JSON.stringify(outcomes)}`);
  }
}

const median = (numbers: number[]) => numbers.toSorted((a, b) => a - b)[numbers.length >> 1];
console.log(variants.join(" "), ": ms | ratio | peak MiB | final MiB");
for (const name of (await $`${out}/main.exe`.text()).trim().split(/\r?\n/)) {
  if (!new RegExp(process.argv[2] ?? "").test(name)) continue;
  const samples: number[][][] = variants.map(() => []);
  const end = Date.now() + 20000;
  for (let run = 0; run < 3 || (run < 31 && Date.now() < end); run++) {
    for (const at of variants.keys()) {
      const index = (at + run) % variants.length;
      samples[index].push((await $`${out}/${variants[index]}.exe ${name}`.text()).split(" ").map(Number));
    }
  }
  const [ms, peak, final] = [0, 1, 2].map(column => samples.map(runs => median(runs.map(it => it[column]))));
  const cells = [
    ms.map(it => it.toPrecision(4)),
    ms.slice(1).map(it => (it / ms[0]).toFixed(2)),
    peak.map(it => (it / 1024).toFixed(0)),
    final.map(it => (it / 1024).toFixed(0)),
  ];
  console.log(name, cells.map(it => it.join(" ")).join(" | "), `n=${samples[0].length}`);
}
