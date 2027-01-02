import { describe, expect, test } from "bun:test";
import { truncateSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const described = String(Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout);

async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}
const CLI = join(import.meta.dir, "../cli.ts");
const build = (cwd: string, path: string, ...flags: string[]) =>
  run(cwd, [bunExe(), CLI, path, "-o", "main", ...flags]);
const MODES = { "with inference": [], "in parts": ["--without", "inference"] };

describe.concurrent.skipIf(!described.includes("INTERFACE"))("machine code", () => {
  test("a malformed procedure is refused", async () => {
    using cwd = tempDir("bun-static-lines", {
      "main.js": `
        import { translate } from "${import.meta.dir}/../src/parts/assemble";
        import { assembleUnlinked } from "${import.meta.dir}/../src/tools";
        for (const assemble of [async text => translate([{ procedures: [], text }]), text => assembleUnlinked(new Blob([text]))])
          for (const type of "iw") {
            const lines = ["Block 0", "Parameters i " + type, "Get i 0", "Get " + type + " 1", "Add 2 3", "Return 4", "", ""];
            console.log(await assemble(Buffer.from(lines.join("\\n"))).then(() => "taken", () => "refused"));
          }`,
    });
    // The back end aborts.
    const cmd = ["sh", "-c", 'ulimit -c 0; exec "$0" main.js', bunExe()];
    const env = { BUN_ENABLE_CRASH_REPORTING: "0", BUN_CRASH_REPORT_URL: undefined, BUN_STATIC_VERIFY: undefined };
    expect(await run(cwd, cmd, env)).toBe("taken\nrefused\n".repeat(2));
  });

  test("random procedures do what an interpreter of their lines does", async () => {
    using cwd = tempDir("bun-static-lines", {});
    const cmd = [bunExe(), join(import.meta.dir, "harden/machine/child.ts"), "lines", process.arch, "ci"];
    for (let n = 0; n < 40; n++) {
      const { totals } = JSON.parse(await run(cwd, [...cmd, `${n}`], { BUN_STATIC_VERIFY: "1" }));
      expect(totals.calls).toBeGreaterThan(0);
    }
  });

  test("the verifier tells of an instruction that keeps its function whole", async () => {
    // cpuid, and a jump through a table.
    const script = `const { X64 } = require("../src/parts/x64");
      for (const code of ["0fa2", "ffe0"])
        try { console.log(X64.decode(Buffer.from(code, "hex"), 0)); } catch (error) { console.log(error.message); }`;
    const decode = (BUN_STATIC_VERIFY: string) => run(import.meta.dir, [bunExe(), "-e", script], { BUN_STATIC_VERIFY });
    expect(await decode("")).toBe("undefined\nundefined\n");
    expect(await decode("1")).toBe("x64.ts lacks the instruction 0fa2\nundefined\n");
  });

  test("a procedure starts with its entry, even if that is cold", async () => {
    const { Leanings } = await import("../src/parts/leanings");
    const [cold, hot, filler, branch, stop] =
      process.arch === "x64"
        ? ["0f1f4100", "0f1f41fe", "4883c001", "0f8405000000", "c3"]
        : ["1f008052", "df1f8052", "00040091", "60000054", "c0035fd6"];
    const code = Buffer.from(cold + filler.repeat(64) + branch + hot + stop + hot + filler + stop, "hex");
    const leanings = new Leanings([]);
    leanings.weigh("f", [], 0);
    const whole = Buffer.concat([Buffer.from(Uint32Array.of(code.length, 16, 0, 0).buffer), code]);
    const first = Buffer.from(leanings.reorder(whole, ["f"], true).unlinked);
    const start = 16 + 16 * first.readUInt32LE(12);
    expect(first.toString("hex", start, start + first.readUInt32LE(0))).toStartWith(filler.repeat(64));
  });
});

describe.concurrent.skipIf(!described.includes("INTERFACE"))("mitigations", () => {
  const MAPS = `
    import { readFileSync } from "node:fs";
    const kept = Array.from({ length: +process.argv[2] }, () => new Uint8Array(process.argv[3] * 2 ** 20));
    for (const bytes of kept) bytes[0] = bytes[bytes.length - 1] = 1;
    console.log(readFileSync("/proc/self/maps", "latin1"), kept.length);`;
  async function mapsOf(cwd: string, env = {}, buffers = 0, megabytes = 0) {
    const lines = (await run(cwd, ["./main", String(buffers), String(megabytes)], env)).matchAll(
      /^(\w+)-(\w+) (...)/gm,
    );
    return Array.from(lines, ([, from, to, rights]) => ({ from: parseInt(from, 16), to: parseInt(to, 16), rights }));
  }

  for (const [name, flags] of Object.entries({ ...MODES, prebuilt: ["--sealed", "--profile", "profile"] }))
    test("the stack and the heap move, and the table of functions is read-only, " + name, async () => {
      const { RUNTIME } = await import("../src/runtime");
      using cwd = tempDir("bun-static-machine", { "main.mjs": MAPS });
      if (name === "prebuilt") (await build(cwd, "main.mjs", "--sealed", "--record", "profile"), await mapsOf(cwd));
      await build(cwd, "main.mjs", ...flags);
      async function layoutOf(env = {}) {
        const maps = (await mapsOf(cwd, env)).filter(m => m.to <= 2 ** 32);
        expect(maps.filter(m => m.rights === "rwx")).toEqual([]);
        expect(maps.find(m => m.to > RUNTIME["&state.functions"])!.rights).toBe("r--");
        const gaps = maps.filter(
          m => m.from > RUNTIME.STACK_BOTTOM && m.from < RUNTIME.HEAP + 2 ** 26 && m.rights === "r--",
        );
        return { stack: gaps[0]?.from, heap: gaps.at(-1)?.to };
      }
      const chosen = (seed: string) => ({ BUN_STATIC_LAYOUT: seed, BUN_STATIC_INSPECT: "0" });
      for (const env of [{}, chosen("0"), chosen("7"), { BUN_STATIC_INSPECT: "1" }]) {
        const layouts = await Promise.all(Array.from({ length: 12 }, () => layoutOf(env)));
        expect(new Set(layouts.map(l => l.stack)).size).toBeGreaterThan(4);
        const heaps = layouts.map(l => l.heap!);
        expect(new Set(heaps).size).toBeGreaterThan(isASAN ? 2 : 4);
        if (!isASAN) expect(Math.max(...heaps) - Math.min(...heaps)).toBeGreaterThan(64 << 20);
        expect(new Set(heaps.map(start => start % (2 << 20))).size).toBeGreaterThan(2);
        expect(Math.max(...heaps.map(start => -start & ((2 << 20) - 1)))).toBeLessThanOrEqual(512 << 10);
      }
      await run(cwd, [bunExe(), CLI, "main.mjs", "-o", "main", ...flags], { BUN_STATIC_INSPECT: "1" });
      expect(await layoutOf(chosen("7"))).toEqual(await layoutOf(chosen("7")));
      expect(await layoutOf(chosen("0"))).toEqual({ stack: undefined, heap: undefined });
      // The gap takes little from a heap that needs all of its room.
      const room = (2 ** 32 - RUNTIME.HEAP) / 2 ** 20;
      for (const seed of isASAN ? "" : "012346") {
        await mapsOf(cwd, chosen(seed), Math.floor(room / 64) - 2, 64);
        await mapsOf(cwd, chosen(seed), 8, 293);
      }
    });

  for (const [name, flags] of Object.entries({ ...MODES, prebuilt: ["--sealed", "--profile", "profile"] }))
    test.skipIf(isASAN)("no input is at the same address in each run, " + name, async () => {
      const { RUNTIME } = await import("../src/runtime");
      using cwd = tempDir("bun-static-machine", {
        "main.mjs": `
          import { existsSync, openSync, readFileSync, readSync } from "node:fs";
          import { spawnSync } from "node:child_process";
          import { join } from "node:path";
          function use(word) {
            const long = (word + "\\n").repeat(4000), json = JSON.stringify([long, word]);
            return [Buffer.from(json), JSON.parse(json)[0], JSON.stringify({ word }), join(word, "..", word), /\\w+/.exec(word)[0], long.replace(/\\n/g, " ")];
          }
          const early = use("declarations"), word = process.argv[2].toUpperCase().repeat(4), kept = use(word);
          existsSync(word)${flags.length ? ', spawnSync("echo", [word])' : ""};
          const memory = openSync("/proc/self/mem", "r"), found = [], bytes = Buffer.alloc(64 << 20);
          for (const line of readFileSync("/proc/self/maps", "latin1").match(/^\\w{8}-\\w{8} rw/gm)) {
            const from = parseInt(line, 16), size = parseInt(line.slice(9), 16) - from;
            if (size > bytes.length) continue;
            const text = bytes.toString("latin1", 0, readSync(memory, bytes, 0, size, from));
            for (const form of [word, word.split("").join("\\0")]) if (text.includes(form)) found.push(from + text.indexOf(form));
          }
          console.log(JSON.stringify(early.length === kept.length && found));`,
      });
      const places = async (): Promise<number[]> => JSON.parse(await run(cwd, ["./main", "stranger"]));
      if (name === "prebuilt") (await build(cwd, "main.mjs", "--sealed", "--record", "profile"), await places());
      await build(cwd, "main.mjs", ...flags);
      const [first, ...others] = await Promise.all(Array.from({ length: 5 }, places));
      expect(first.filter(at => others.every(other => other.includes(at)))).toEqual([]);
      expect(first.some(at => at > RUNTIME.CODE && at < RUNTIME.CARDS)).toBe(true);
    });

  test("behind a large prebuilt heap, the heap starts with a huge page", async () => {
    const { RUNTIME } = await import("../src/runtime");
    const rows = Array.from({ length: 2000 }, (_, n) => `const r${n} = [${"{ a: [1, 2], b: {} },".repeat(24)}];`);
    const all = `const all = [${rows.map((_, n) => "r" + n)}];`;
    using cwd = tempDir("bun-static-machine", {
      "main.mjs": rows.join("\n") + all + MAPS + "console.log(all[process.argv[2]].length);",
    });
    await build(cwd, "main.mjs", "--sealed", "--without=inference", "--record", "profile");
    await mapsOf(cwd);
    await build(cwd, "main.mjs", "--sealed", "--without=inference", "--profile", "profile");
    for (let n = 0; n < 6; n++) {
      const maps = (await mapsOf(cwd)).filter(m => m.from >= RUNTIME.HEAP && m.to <= RUNTIME.HEAP_END);
      expect(maps[0].to - maps[0].from).toBeGreaterThan(2 << 20);
      expect(maps.findLast(m => m.rights === "r--")!.to % (2 << 20)).toBe(0);
    }
  });

  for (const [name, flags] of Object.entries({ ...MODES, sealed: ["--sealed"] }))
    test("what ld.so has filled in is read-only, " + name, async () => {
      using cwd = tempDir("bun-static-relocated", { "main.mjs": MAPS });
      await build(cwd, "main.mjs", ...flags);
      const [file, maps] = [Buffer.from(await Bun.file(join(cwd, "main")).arrayBuffer()), await mapsOf(cwd)];
      const word = (at: number) => file.readUIntLE(at, 6);
      let dynamic = word(32);
      while (file.readUInt32LE(dynamic) !== 2) dynamic += 56;
      const tags: Record<number, number> = {};
      for (let at = word(dynamic + 8); word(at); at += 16) tags[word(at)] = word(at + 8);
      const { 2: sizeOfRelocations, 3: got, 25: initializers, 26: finalizers } = tags;
      const addresses = [word(dynamic + 16), got, got + 16 + sizeOfRelocations / 3, initializers, finalizers];
      expect(addresses.map(at => maps.find(m => m.to > at)!.rights)).toEqual(addresses.map(() => "r--"));
      // The data that trimming may take comes last. See src/relocated.lds.
      const { from, to } = maps.find(m => m.to > got)!;
      expect(got - from).toBeLessThan(to - got);
      if (isASAN || !Bun.which("patchelf")) return;
      await run(cwd, ["patchelf", "--set-rpath", "/opt/lib", "main"]);
      expect((await mapsOf(cwd)).find(m => m.to > got)!.rights).toBe("r--");
    });

  for (const [name, flags] of Object.entries(MODES))
    test.skipIf(isASAN || !Bun.which("cc"))("memory cannot become executable, as in AOT, " + name, async () => {
      using cwd = tempDir("bun-static-mdwe", {
        "main.js": `console.log("ready"); for (const end = Date.now() + 60000; Date.now() < end; );`,
        "probe.c": `
          #include <signal.h>
          #include <sys/mman.h>
          #include <sys/prctl.h>
          #include <unistd.h>
          static void probe(int signal) {
            int bits = prctl(66, 0, 0, 0, 0), fails = mmap(0, 1, PROT_WRITE | PROT_EXEC, MAP_PRIVATE | MAP_ANON, -1, 0) == MAP_FAILED;
            _exit(16 + 4 * fails + (bits < 0 ? 0 : bits));
          }
          __attribute__((constructor)) static void start(void) { signal(SIGUSR2, probe); }`,
      });
      await run(cwd, ["cc", "-shared", "-fPIC", "probe.c", "-o", "probe.so"]);
      await Promise.all([
        build(cwd, "main.js", ...flags),
        run(cwd, [bunExe(), "compile", "main.js", "--outfile", "aot"]),
      ]);
      async function probe(path: string) {
        await using proc = Bun.spawn([path], { cwd: String(cwd), env: { ...bunEnv, LD_PRELOAD: "./probe.so" } });
        await proc.stdout.getReader().read();
        return (proc.kill("SIGUSR2"), await proc.exited);
      }
      const expected = await probe("./aot");
      expect(expected).toBeWithin(16, 24);
      expect(await probe("./main")).toBe(expected);
    });

  test.skipIf(isASAN || !Bun.which("cc"))("a kernel without getrandom, and one with large pages", async () => {
    using cwd = tempDir("bun-static-kernels", {
      "main.js": `console.log(Math.random());`,
      "old.c": `
        #include <errno.h>
        #include <linux/filter.h>
        #include <linux/seccomp.h>
        #include <sys/prctl.h>
        #include <sys/syscall.h>
        #include <unistd.h>
        __attribute__((constructor)) static void start(void) {
          struct sock_filter filter[] = {
            BPF_STMT(BPF_LD | BPF_W | BPF_ABS, 0),
            BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_getrandom, 0, 1),
            BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | ENOSYS),
            BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
          };
          struct sock_fprog program = { 4, filter };
          if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) || prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &program)) _exit(9);
        }`,
      "large.c": `int getpagesize(void) { return 262144; }`,
    });
    for (const name of ["old", "large"]) await run(cwd, ["cc", "-shared", "-fPIC", `${name}.c`, "-o", `${name}.so`]);
    await build(cwd, "main.js");
    const draw = () => run(cwd, ["./main"], { LD_PRELOAD: "./old.so" });
    expect(await draw()).not.toBe(await draw());
    expect(await run(cwd, ["sh", "-c", "LD_PRELOAD=./large.so ./main 2>&1; echo $?"])).toBe(
      "fatal: cannot map the static program: the page size of this kernel is too large\n70\n",
    );
  });

  test("the latest match of the declarations outlasts the build", async () => {
    using cwd = tempDir("bun-static-machine", {
      "main.mjs": `
        const has = n => /b(.)/.test("ab" + n + "c"), all = [1, 2].map(has);
        if (process.argv[2]) console.log(all.length, RegExp.$1, RegExp.input, RegExp.rightContext);`,
    });
    for (const flag of ["--record", "--profile"]) {
      await build(cwd, "main.mjs", "--sealed", flag, "profile");
      expect(await run(cwd, ["./main", "1"])).toBe("2 2 ab2c c\n");
    }
  });

  test.skipIf(isASAN)("a large executable starts wherever the heap of libc is, or is not built", async () => {
    const { RUNTIME } = await import("../src/runtime");
    using cwd = tempDir("bun-static-machine", {
      "main.mjs": `import path from "./asset.bin" with { type: "file" }; console.log(Bun.file(path).size >> 20);`,
      "asset.bin": "",
    });
    truncateSync(join(cwd, "asset.bin"), 300 << 20);
    await build(cwd, "main.mjs", "--without", "inference", "--exec-argv=--smol");
    for (let n = 0; n < 40; n++) expect(await run(cwd, ["./main"])).toBe("300\n");
    truncateSync(join(cwd, "asset.bin"), RUNTIME.IMAGE);
    await using proc = Bun.spawn([bunExe(), CLI, "main.mjs", "-o", "main"], {
      cwd: String(cwd),
      env: bunEnv,
      stderr: "pipe",
    });
    expect(await proc.stderr.text()).toContain("MB too large");
    expect(await proc.exited).toBe(1);
  });

  async function twins() {
    const { hashOf } = await import("../src/image");
    for (let n = 0, seen = new Map<number, string>(); ; n++) {
      const word = Bun.hash(String(n)).toString(36).slice(-8);
      const other = seen.getOrInsert(hashOf(word), word);
      if (other !== word && hashOf(other + other) === hashOf(word + word)) return [word, other];
    }
  }
  for (const [name, flags] of Object.entries(MODES))
    test("keys that collide do not take quadratic time, " + name, async () => {
      using cwd = tempDir("bun-static-machine", {});
      await build(cwd, join(import.meta.dir, "harden/machine/collisions.mjs"), ...flags);
      expect(await run(cwd, ["./main", ...(await twins())])).toBe("done\n");
    });

  test("keys that collide are found when they have moved, or are compressed", async () => {
    using cwd = tempDir("bun-static-machine", {
      "main.mjs": `
        const keyOf = n => (512 + n).toString(2).replace(/./g, bit => process.argv[2 + +bit]).padEnd(2500, n % 2 ? "é" : "あ");
        const [map, names, objects] = [new Map(), {}, []];
        for (let n = 0; n < 300; n++) {
          map.set(keyOf(n), (names[keyOf(n)] = n)).set((objects[n] = {}), n).set(BigInt(n), n);
          if (n % 10 === 0) await new Promise(setImmediate);
        }
        console.log(objects.every((o, n) => [map.get(o), map.get(keyOf(n)), map.get(BigInt(n)), names[keyOf(n)]].every(x => x === n)));`,
    });
    await build(cwd, "main.mjs", "--sealed", "--check");
    const pair = await twins();
    for (const seed of "1234") expect(await run(cwd, ["./main", ...pair], { BUN_STATIC_STRESS: seed })).toBe("true\n");
  });
});
