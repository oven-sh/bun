// The text of a huge file is not there twice if that would not fit. See str_of_huge in bridge.h.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

const SIZE = 3e7;
const SOURCE = `import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
const peak = () => 1024 * /VmHWM:\\s*(\\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1];
async function read() {
  const before = peak();
  const text = await readFile(process.argv[2], "utf8");
  const growth = peak() - before;
  let hash = 0;
  for (let n = 0; n < text.length; n++) hash = (Math.imul(hash, 31) + text.charCodeAt(n)) | 0;
  return JSON.stringify({ hash, growth });
}
`;
const SCRIPT = "console.log(await read());";
const SERVER = `const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: async () => new Response(await read()) });
console.log(await (await fetch(server.url)).text());
await server.stop(true);`;

describe.skipIf(!hasTier || isASAN).each([
  ["a script", "inference", SCRIPT],
  ["a server", "inference", SERVER],
  ["a server", "parts", SERVER],
])("%s, --without %s", (_, without, end) => {
  let directory: ReturnType<typeof tempDir>;
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return stdout;
  }
  const compile = (...options: string[]) =>
    run([bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "--without", without, ...options]);
  beforeAll(async () => {
    directory = tempDir("bun-static-huge-reads", { "main.mjs": SOURCE + end });
    await compile("-o", "main");
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  /** Checks the text, and returns by how many times the file's size the peak has grown. */
  async function read(program: string, start: Buffer, size: number, env: object) {
    const bytes = Buffer.concat([start, Buffer.alloc(size, "a line of text\n")]);
    await Bun.write(join(String(directory), "text"), bytes);
    const { hash, growth } = JSON.parse(await run([program, "text"], env));
    const text = bytes.toString();
    let expected = 0;
    for (let n = 0; n < text.length; n++) expected = (Math.imul(expected, 31) + text.charCodeAt(n)) | 0;
    expect(hash).toBe(expected);
    return growth / size;
  }

  test.skipIf(targetsASAN).each([
    ["wide", Buffer.from("→")],
    ["invalid", Buffer.from([0xe6])],
  ])(
    "%s text is not there twice near the limit",
    async (_, start) => {
      // The bytes take the file's size, and the text twice that.
      expect(await read("./main", start, SIZE, { BUN_STATIC_MEMORY_MB: "125" })).toBeLessThan(3.6);
    },
    120_000,
  );

  test("a text that is handed over stays the same", async () => {
    // Without --check, a release build ignores BUN_STATIC_STRESS.
    await compile("-o", "checked", "--check");
    for (const start of ["a", "é", "→"])
      for (let seed = 1; seed <= 4; seed++)
        await read("./checked", Buffer.from(start), 3e6, { BUN_STATIC_STRESS: String(seed) });
  }, 300_000);
});

describe.skipIf(!hasTier || isASAN)("a large Bun.file in a server without the system library", () => {
  const source = String.raw`import { readFileSync } from "node:fs";
  const peak = () => 1024 * /VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1];
  const held = [];
  async function read() {
    const [file, how] = [Bun.file("text"), process.argv[2]];
    // A program only looks for its limit once it has taken some memory.
    if (how === "grown") while (held.length < 24) held.push(Buffer.alloc(1e6, 1));
    if (how === "caught") return file.text().then(() => "read", error => String(error.name));
    const before = peak();
    let hash = 0;
    if (how === "bytes") {
      const bytes = await file.bytes();
      for (let n = 0; n < bytes.length; n++) hash = (Math.imul(hash, 31) + bytes[n]) | 0;
      return JSON.stringify({ hash, length: bytes.length });
    }
    const text = how === "json" ? String(await file.json().catch(error => error.name)) : await file.text();
    const growth = peak() - before;
    for (let n = 0; n < text.length; n++) hash = (Math.imul(hash, 31) + text.charCodeAt(n)) | 0;
    return JSON.stringify({ hash, length: text.length, growth });
  }`;
  let directory: ReturnType<typeof tempDir>;
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return stdout;
  }
  const write = (size: number, start: string | number[] = "", end: string | number[] = "") =>
    Bun.write(
      join(String(directory), "text"),
      Buffer.concat([Buffer.from(start), Buffer.alloc(size, "some words "), Buffer.from(end)]),
    );
  const compile = (output: string, without: string, ...options: string[]) =>
    run([bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "--without", without, "-o", output, ...options]);
  beforeAll(async () => {
    directory = tempDir("bun-static-huge-reads", { "main.mjs": source + SERVER });
    await Promise.all([compile("main", "parts"), compile("checked", "parts", "--check")]);
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  test.skipIf(targetsASAN).each([
    ["near the limit", { BUN_STATIC_MEMORY_MB: "125" }],
    ["with plenty of memory", {}],
  ])(
    "ASCII is not there twice %s",
    async (_, env) => {
      await write(2 * SIZE);
      const { length, growth } = JSON.parse(await run(["./main", "grown"], env));
      expect(length).toBe(2 * SIZE);
      expect(growth / length).toBeLessThan(1.6);
    },
    120_000,
  );

  test.skipIf(targetsASAN)(
    "invalid text is not there twice in parts",
    async () => {
      const bytes = Buffer.alloc(2 * SIZE, "слово 12, abc");
      bytes[0] = 0xe9;
      await Promise.all([compile("parts", "inference,system"), Bun.write(join(String(directory), "text"), bytes)]);
      const { length, growth } = JSON.parse(await run(["./parts", "text"]));
      expect(length).toBe(bytes.toString().length);
      expect(growth / (bytes.length + 2 * length)).toBeLessThan(1.12);
    },
    600_000,
  );

  test.skipIf(targetsASAN || !Bun.which("cc"))(
    "the read is rejected if the last addresses go while its bytes move",
    async () => {
      // It stands in for threads that read other files.
      const taker = `#include <sys/mman.h>
      #include <sys/syscall.h>
      #include <unistd.h>
      int madvise(void* start, size_t size, int advice) {
        static int count;
        if (advice == MADV_DONTNEED && size == 2 << 20 && syscall(SYS_gettid) == getpid() && ++count == 8) {
          void* rest = mmap(0, 32 << 20, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
          while (mmap(0, 1 << 20, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0) != MAP_FAILED) {}
          munmap(rest, 32 << 20), usleep(50000);
        }
        return syscall(SYS_madvise, start, size, advice);
      }`;
      await Promise.all([write(2 * SIZE, "→"), Bun.write(join(String(directory), "taker.c"), taker)]);
      await run(["cc", "-shared", "-fPIC", "taker.c", "-o", "taker.so"]);
      const cmd = ["sh", "-c", "ulimit -v 2000000 && LD_PRELOAD=./taker.so exec ./main caught"];
      expect(await run(cmd)).toBe("RangeError\n");
    },
    120_000,
  );

  test.skipIf(targetsASAN || !Bun.which("cc")).each(["follows", "refuses"])(
    "bytes ask for the pages of one step at a time, and the kernel %s that",
    async kernel => {
      // It prints a + for each request whose pages have all been written by the end of the step.
      const watcher = `#include <sys/mman.h>
      #include <sys/prctl.h>
      #include <sys/syscall.h>
      #include <unistd.h>
      enum { POPULATE_WRITE = 23, follows = POPULATE_WRITE, refuses = -1 };
      __attribute__((constructor)) static void begin(void) { prctl(PR_SET_THP_DISABLE, 1, 0, 0, 0); }
      int madvise(void* start, size_t size, int advice) {
        static __thread char *at, *end;
        int is_request = advice == POPULATE_WRITE && size >= 2 << 20;
        if (at) {
          while (at < end && *at) at++;
          write(1, at == end ? "+" : "-", 1), at = 0;
        }
        if (is_request) at = start, end = at + size;
        return syscall(SYS_madvise, start, size, is_request ? ${kernel} : advice);
      }`;
      await Bun.write(join(String(directory), "watcher.c"), watcher);
      // With the default model, a recent toolchain asks for a newer libc than the system may have.
      await run(["cc", "-shared", "-fPIC", "-ftls-model=initial-exec", "watcher.c", "-o", "watcher.so"]);
      // The bytes of the smaller one do not start at a page.
      for (const size of [15e6, SIZE + 1]) {
        await write(size);
        const output = await run(["./main", "bytes"], { LD_PRELOAD: "./watcher.so", BUN_STATIC_TRUST_SECCOMP: "1" });
        expect(output.replace(/^\++/, "")).toBe(await run([bunExe(), "main.mjs", "bytes"]));
        expect(output.indexOf("{")).toBeGreaterThanOrEqual(size >> 22);
      }
    },
    120_000,
  );

  test.skipIf(targetsASAN || !Bun.which("cc"))(
    "bytes do not ask for their pages under a seccomp filter",
    async () => {
      // The allocator makes smaller requests of its own.
      const filter = `#include <linux/filter.h>
      #include <linux/seccomp.h>
      #include <stddef.h>
      #include <sys/prctl.h>
      #include <sys/syscall.h>
      #include <unistd.h>
      #define LOAD(field) BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, field))
      __attribute__((constructor)) static void begin(void) {
        enum { POPULATE_WRITE = 23 };
        struct sock_filter code[] = {
          LOAD(nr), BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_madvise, 0, 5),
          LOAD(args[2]), BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, POPULATE_WRITE, 0, 3),
          LOAD(args[1]), BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 2 << 20, 0, 1),
          BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
          BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
        };
        struct sock_fprog program = { sizeof code / sizeof *code, code };
        if (prctl(PR_SET_THP_DISABLE, 1, 0, 0, 0) || prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) _exit(9);
        if (prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &program)) _exit(9);
      }`;
      await Promise.all([write(SIZE), Bun.write(join(String(directory), "filter.c"), filter)]);
      await run(["cc", "-shared", "-fPIC", "filter.c", "-o", "filter.so"]);
      const output = await run(["./main", "bytes"], { LD_PRELOAD: "./filter.so", BUN_STATIC_TRUST_SECCOMP: "" });
      expect(output).toBe(await run([bunExe(), "main.mjs", "bytes"]));
    },
    120_000,
  );

  test("each kind of content is as in Bun", async () => {
    const ends: [string | number[], string | number[]][] = [
      ['"', '"'],
      ['\ufeff"', '"'],
      ['"', '→"'],
      ["\0", "\x7f"],
      ["", [0x80]],
      ["é", ""],
      ["😀", ""],
      ["→", [0xe2, 0x86]],
      [[0xff, 0xfe], ""],
    ];
    for (const [n, [start, end]] of ends.entries()) {
      await write(16 << 20, start, end);
      for (const how of ["text", "json", "bytes"]) {
        const { hash, length } = JSON.parse(await run([bunExe(), "main.mjs", how]));
        const outputs = await Promise.all([
          run(["./main", how]),
          run(["./main", how], { BUN_STATIC_MEMORY_MB: "40" }),
          run(["./checked", how], { BUN_STATIC_STRESS: String(n + 1) }),
        ]);
        for (const output of outputs) expect(JSON.parse(output)).toMatchObject({ hash, length });
      }
    }
  }, 300_000);
});
