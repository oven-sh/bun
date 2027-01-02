// A heap that outgrows the addresses below 4 GB. See "The upper heap" in DESIGN.md.

import { describe, expect, test } from "bun:test";
import { totalmem } from "node:os";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { spawnWatched } from "./shortage";
import { hasTier, targetsASAN } from "./tier";

const CLI = join(import.meta.dir, "../cli.ts");
const sourceOf = (name: string) => join(import.meta.dir, `upper/${name}.mjs`);
const [HELD, MIXED] = ["held", "mixed"].map(sourceOf);
const MODES = ["parts", "closed,parts", "inference"];

async function run(cwd: string, cmd: string[], variables = {}) {
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, env: { ...bunEnv, ...variables }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout.trim();
}
const build = (cwd: string, source: string, without: string, variables = {}) =>
  run(cwd, [bunExe(), CLI, source, "-o", "main", `--without=${without}`], variables);

describe.skipIf(!hasTier).each(MODES)("a large heap, without %s", without => {
  async function bytesFor(expression: string, count: number, variables = {}) {
    using cwd = tempDir("bun-static-upper", {
      "main.js": `
        const [all, filler] = [[], "abcdefghi".repeat(1000)];
        for (let n = 0; n < +process.argv[2]; n++) all.push(${expression});
        console.log(all.filter(x => (x.length ?? x.get("b")) > 1).length);`,
    });
    await build(cwd, "main.js", without, variables);
    await using proc = Bun.spawn({ cmd: ["./main", `${count}`], cwd: `${cwd}`, env: bunEnv });
    expect([await proc.stdout.text(), await proc.exited]).toEqual([`${count}\n`, 0]);
    return proc.resourceUsage()!.maxRSS / count;
  }
  test.concurrent.skipIf(isASAN || targetsASAN)(
    "has little padding behind strings",
    async () => expect(await bytesFor("(n + filler).toUpperCase()", 2.5e4)).toBeWithin(1000, 11500),
    600_000,
  );
  test.concurrent.skipIf(isASAN || targetsASAN)(
    "has no more of it just before it is extended",
    async () => {
      const bytes = await bytesFor("(n + filler).toUpperCase()", 4e4, { BUN_STATIC_LOWER_HEAP: "500" });
      expect(bytes).toBeWithin(1000, 11000);
    },
    600_000,
  );
  test.concurrent.skipIf(isASAN || targetsASAN)(
    "has no tables for small maps",
    async () => expect(await bytesFor('new Map().set("a", n).set("b", 2)', 5e6)).toBeWithin(50, 190),
    600_000,
  );
  test.concurrent.each([
    ["spans", ["1000", "8"]],
    ["few", ["1"]],
  ])(
    "runs %s.mjs",
    async (name, args) => {
      using cwd = tempDir("bun-static-upper", {});
      const source = join(import.meta.dir, `upper/${name}.mjs`);
      for (const variables of isASAN || targetsASAN ? [{}] : [{}, { BUN_STATIC_LOWER_HEAP: "6" }]) {
        await build(cwd, source, without, { ...variables, BUN_STATIC_ACT_LARGE: "1" });
        expect(await run(cwd, ["./main", ...args])).toBe(await run(cwd, [bunExe(), source, ...args]));
      }
    },
    600_000,
  );
});

// AddressSanitizer has its shadow there.
describe.skipIf(!hasTier || isASAN || targetsASAN)("the upper heap", () => {
  test.skipIf(totalmem() < 15 * 2 ** 30).each(MODES)(
    "takes what does not fit below 4 GB, without %s",
    async without => {
      using cwd = tempDir("bun-static-upper", {});
      await build(cwd, HELD, without);
      // The lists go on past 8 GB.
      for (const [kind, megabytes] of Object.entries({ nodes: "3500", texts: "3500", lists: "7500" }))
        expect(await run(cwd, ["./main", kind, megabytes])).toBe(megabytes);
    },
    600_000,
  );

  test.skipIf(totalmem() < 15 * 2 ** 30)(
    "ends with an error under a limit on addresses",
    async () => {
      using cwd = tempDir("bun-static-upper", {
        "main.js": `
          const [all, bytes] = [[], Buffer.alloc(2e8, 97)];
          try { for (;;) all.push(bytes.toString("latin1")); } catch (error) { console.log(error.name, all.length > 16); }`,
      });
      await build(cwd, "main.js", "inference");
      expect(await run(cwd, ["sh", "-c", "ulimit -v 12000000; ./main"])).toBe("RangeError true");
    },
    600_000,
  );

  test.skipIf(totalmem() < 15 * 2 ** 30).each(MODES)(
    "refuses an array that does not fit at its end, without %s",
    async without => {
      using cwd = tempDir("bun-static-upper", {
        "main.js": `
          const all = [];
          try { for (;;) all.push(new Array(+process.argv[2]).fill(0.5)); } catch (error) { console.log(error.name, all.length > 16); }`,
      });
      await build(cwd, "main.js", without);
      expect(await run(cwd, ["sh", "-c", "ulimit -v 12000000; ./main 25000000"])).toBe("RangeError true");
    },
    600_000,
  );

  test.skipIf(totalmem() < 15 * 2 ** 30).each(MODES)(
    "refuses to grow a map, whether or not a limit lets it begin, without %s",
    async without => {
      using cwd = tempDir("bun-static-upper", {
        "main.js": `
          const ballast = Array.from({ length: +process.argv[2] }, () => new Array(1e6).fill(0.5));
          const map = new Map();
          try { for (let n = 0; ; n++) map.set(n, n); } catch (error) { console.log(error.name, ballast.length, map.size > 1e5); }`,
      });
      await build(cwd, "main.js", without);
      for (const [limit, count] of [
        [34e5, 300],
        [45e5, 440],
      ])
        expect(await run(cwd, ["sh", "-c", `ulimit -d ${limit}; ./main ${count}`])).toBe(`RangeError ${count} true`);
    },
    600_000,
  );

  test.skipIf(totalmem() < 15 * 2 ** 30).each(MODES)(
    "refuses bytes when those outside have taken its addresses, without %s",
    async without => {
      using cwd = tempDir("bun-static-upper", {
        "main.js": `
          const ballast = Array.from({ length: +process.argv[2] }, () => new Array(1e6).fill(0.5));
          const all = [];
          for (let size = 2e9; size > 1e6; )
            try { all.push(new Uint8Array(size)); } catch { size = Math.floor(size * 0.97); }
          console.log(ballast.length, all.length > 0);`,
      });
      await build(cwd, "main.js", without);
      expect(await run(cwd, ["sh", "-c", "ulimit -d 4000000; ./main 280"])).toBe("280 true");
      expect(await run(cwd, ["sh", "-c", "ulimit -d 5000000; ./main 300"])).toBe("300 true");
    },
    600_000,
  );

  test.skipIf(totalmem() < 15 * 2 ** 30)(
    "a collection knows what has just been mapped outside",
    async () => {
      using cwd = tempDir("bun-static-upper", {
        "main.js": `
          const all = [];
          try {
            for (const count = +process.argv[2]; ; ) {
              const table = process.argv[3] ? new Set() : new Map();
              all.push(table);
              for (let n = 0; n < count; n++) process.argv[3] ? table.add(n) : table.set(n, n);
            }
          } catch (error) { console.log(error.name, all.length > 3); }`,
      });
      await build(cwd, "main.js", "parts");
      expect(await run(cwd, ["sh", "-c", "ulimit -d 5000000; ./main 2e7"])).toBe("RangeError true");
    },
    600_000,
  );

  test.skipIf(totalmem() < 15 * 2 ** 30)(
    "refuses a body whose number does not fit at its end",
    async () => {
      using cwd = tempDir("bun-static-upper", {
        "main.mjs": `
          const [all, bytes] = [[], Buffer.alloc(5e7, "1")];
          try { for (;;) all.push(bytes.toString("latin1", 0, 1e7)); } catch {}
          console.log(await new Response(bytes).json().catch(error => error.name), all.length > 300);`,
      });
      await build(cwd, "main.mjs", "inference");
      expect(await run(cwd, ["sh", "-c", "ulimit -v 12000000; ./main"])).toBe("RangeError true");
    },
    600_000,
  );

  test.skipIf(totalmem() < 15 * 2 ** 30)(
    "does not collect after each job for strings that it cannot shelve",
    async () => {
      using cwd = tempDir("bun-static-upper", {
        "main.mjs": `
        const bytes = Buffer.alloc(1e5, 97), all = Array.from({ length: 32000 }, () => bytes.toString("latin1"));
        for (let n = 0; n < 2000; n++) {
          if (n % 100 === 0) for (let k = 0; k < 1000; k++) globalThis.last = bytes.toString("latin1");
          await new Promise(setImmediate);
        }
        console.log(all.length);`,
      });
      await build(cwd, "main.mjs", "inference");
      const output = await run(cwd, ["sh", "-c", "./main 2>&1"], { BUN_STATIC_STATS: "1" });
      expect(+/collections: (\d+)/.exec(output)![1]).toBeLessThan(500);
    },
    600_000,
  );

  test.skipIf(totalmem() < 15 * 2 ** 30)(
    "has an object with 130 million properties",
    async () => {
      using cwd = tempDir("bun-static-upper", {
        "main.js": `
          const o = {};
          for (let n = 0; n < +process.argv[2]; n++) o[n] = n;
          o.total = 0;
          for (let n = 0; n < 1000; n++) o.total += o[n];
          console.log(o.total);`,
      });
      await build(cwd, "main.js", "inference");
      expect(await run(cwd, ["./main", "13e7"])).toBe("499500");
    },
    600_000,
  );

  test.concurrent(
    "releases a response that has been dropped",
    async () => {
      using cwd = tempDir("bun-static-upper", {});
      await build(cwd, sourceOf("unread"), "inference", { BUN_STATIC_LOWER_HEAP: "0.01" });
      expect(await run(cwd, ["./main"])).toBe("0\n0\n0");
    },
    600_000,
  );

  test.concurrent(
    "may begin within a region",
    async () => {
      using cwd = tempDir("bun-static-upper", {});
      await build(cwd, sourceOf("region"), "parts", { BUN_STATIC_LOWER_HEAP: "0.3" });
      for (let pages = 0; pages < 10; pages++) expect(await run(cwd, ["./main", "" + pages])).toBe("131071 true");
    },
    600_000,
  );

  test.concurrent(
    "may begin with a small memory of WebAssembly",
    async () => {
      using cwd = tempDir("bun-static-upper", {});
      await build(cwd, sourceOf("windows"), "inference", { BUN_STATIC_LOWER_HEAP: "3" });
      expect(await run(cwd, ["./main"])).toBe("true");
    },
    600_000,
  );

  test.skipIf(totalmem() < 30 * 2 ** 30)(
    "has an array of over 4 GB of inline objects",
    async () => {
      using cwd = tempDir("bun-static-upper", {});
      await build(cwd, sourceOf("rows"), "parts");
      expect(await run(cwd, ["./main", "3e8"])).toBe("true");
    },
    600_000,
  );

  test.skipIf(totalmem() < 30 * 2 ** 30)(
    "does not keep what has left a linked queue",
    async () => {
      using cwd = tempDir("bun-static-upper", {});
      await build(cwd, sourceOf("linked"), "inference");
      expect(await run(cwd, ["./main", "8e7", "0"])).toBe("true true");
      // Here, the high half of an address is 3.
      expect(await run(cwd, ["./main", "0", "11000"])).toBe("true true");
    },
    600_000,
  );

  test.skipIf(totalmem() < 60 * 2 ** 30)(
    "ends a server that fills it with small objects, but not before it is full",
    async () => {
      using cwd = tempDir("bun-static-upper", {
        "main.js": `
          const kept = [];
          let chain = null;
          function fetch({ url }) {
            if (url.endsWith("/count")) return new Response(String(kept.length > 9000));
            while (url.endsWith("/fill")) chain = { next: chain };
            if (url.endsWith("/chain")) return new Response(String(chain?.next));
            const rows = [];
            for (let id = 0; id < 4000; id++) {
              const row = [];
              for (let n = 0; n < 60; n++) row.push(id + n + 0.5);
              rows.push({ row, id });
            }
            return kept.push(rows), new Response("kept");
          }
          console.log(String(Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch }).port));`,
      });
      await build(cwd, "main.js", "parts");
      await using server = spawnWatched(["./main"], `${cwd}`, bunEnv);
      const port = parseInt(Buffer.from((await server.stdout.getReader().read()).value!).toString());
      // A GET would be sent again after a reset.
      const ask = (path: string) =>
        fetch(`http://127.0.0.1:${port}/${path}`, { method: "POST" }).then(reply => reply.text(), String);
      let n = 0;
      while (n < 15000 && !server.shortages() && (await ask("")) === "kept") n++;
      expect(await ask("count")).toBe("true");
      // Bun would go on for as long as the machine has memory.
      while (n < 15000 && (await ask("")) === "kept") n++;
      expect(n).toBeLessThan(15000);
      // If it is an array that has found no room, that has only thrown.
      await ask("fill");
      expect(server.errors()).toContain("fatal: out of memory");
      expect(await server.exited).toBe(70);
    },
    900_000,
  );

  test.concurrent(
    "does not keep a list for lying across a multiple of 4 GB",
    async () => {
      using cwd = tempDir("bun-static-upper", {});
      await build(cwd, sourceOf("across"), "inference", { BUN_STATIC_UPPER_HEAP: "always" });
      for (const gigabytes of [8, 12, 16, 20])
        expect(await run(cwd, ["./main"], { BUN_STATIC_UPPER_SEED: String(gigabytes * 2 ** 30 - 2e7) })).toBe(
          "8000000 true",
        );
    },
    600_000,
  );

  test.concurrent.each(["parts", "inference"])(
    "is not needed for a large cell where garbage has nearly filled the heap, --without %s",
    async without => {
      using cwd = tempDir("bun-static-upper", {
        "main.js": `
          const ballast = [];
          const lists = [];
          function add(count) {
            const list = [];
            for (let n = 0; n < count; n++) list.push(new Array(100).fill(n + 0.5));
            lists.push(list);
          }
          add(180000 * process.argv.length);
          try {
            for (;;) ballast.push(new Uint8Array(1e7));
          } catch {}
          ballast.length -= 6;
          Bun.gc(true);
          // These must not go to the pages that the first have shunned.
          add(20000);
          lists[0].length = 0;
          Bun.gc(true);
          ballast.push(new Uint8Array(1e8));
          console.log(lists[1].length, ballast.at(-1).length);`,
      });
      await build(cwd, "main.js", without);
      const env = { ...bunEnv, BUN_STATIC_BYTES_INSIDE: "1" };
      await using proc = Bun.spawn(["./main"], { cwd: `${cwd}`, env, stderr: "pipe" });
      const results = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(results).toEqual(["20000 100000000\n", "", 0]);
    },
    600_000,
  );

  test.concurrent(
    "has the elements of an array that was sparse",
    async () => {
      using cwd = tempDir("bun-static-upper", {});
      await build(cwd, sourceOf("sparse"), "parts", { BUN_STATIC_LOWER_HEAP: "0.01" });
      expect(await run(cwd, ["./main"])).toBe("true");
    },
    600_000,
  );

  test.skipIf(!Bun.which("cc"))(
    "where memory may not become executable",
    async () => {
      using cwd = tempDir("bun-static-upper", {
        "strict.c": `
          #include <errno.h>
          #include <linux/filter.h>
          #include <linux/seccomp.h>
          #include <sys/mman.h>
          #include <sys/prctl.h>
          #include <sys/syscall.h>
          #include <unistd.h>
          __attribute__((constructor)) static void start(void) {
            struct sock_filter filter[] = {
              BPF_STMT(BPF_LD | BPF_W | BPF_ABS, 0),
              BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_mprotect, 0, 3),
              BPF_STMT(BPF_LD | BPF_W | BPF_ABS, 32),
              BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, PROT_EXEC, 0, 1),
              BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM),
              BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
            };
            struct sock_fprog program = { 6, filter };
            if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) || prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &program)) _exit(9);
          }`,
      });
      await run(cwd, ["cc", "-shared", "-fPIC", "strict.c", "-o", "strict.so"]);
      await build(cwd, HELD, "parts", { BUN_STATIC_LOWER_HEAP: "3" });
      expect(await run(cwd, ["./main", "nodes", "50"], { LD_PRELOAD: "./strict.so" })).toBe("50");
    },
    600_000,
  );

  test.concurrent(
    "may begin while no file can be made",
    async () => {
      using cwd = tempDir("bun-static-upper", {
        "main.mjs": `
        import { openSync } from "node:fs";
        console.log("start");
        try { for (let n = 0; n < 100; n++) openSync("/dev/null"); } catch {}
        console.log(Array.from({ length: process.argv[2] }, (_, n) => ({ text: "text " + n })).at(-1).text);`,
      });
      await build(cwd, "main.mjs", "inference", { BUN_STATIC_LOWER_HEAP: "6" });
      for (const limit of ["-n 50", "-f 100"])
        expect(await run(cwd, ["sh", "-c", `ulimit ${limit}; ./main 1e6`])).toBe("start\ntext 999999");
    },
    600_000,
  );

  test.concurrent(
    "does not have to begin while cells move",
    async () => {
      using cwd = tempDir("bun-static-upper", {
        "main.mjs": `
        const all = [];
        for (let n = 0; n < 9000; n++) if ((all.push({ n, text: "text " + n }), n % process.argv[2] === 0)) await new Promise(setImmediate);
        console.log(all.at(-1).text);`,
      });
      await run(cwd, [bunExe(), CLI, "main.mjs", "-o", "main", "--without=inference", "--check"], {
        BUN_STATIC_LOWER_HEAP: "0.5",
      });
      for (const BUN_STATIC_STRESS of ["1", "3"])
        for (const step of ["10", "500"])
          expect(await run(cwd, ["./main", step], { BUN_STATIC_STRESS })).toBe("text 8999");
    },
    600_000,
  );

  test.concurrent.each(MODES)(
    "has the elements of sparse arrays, without %s",
    async without => {
      using cwd = tempDir("bun-static-upper", {
        "main.mjs": `
        const [gathered, thinned] = [[], []], count = 1e6 * process.argv.length;
        for (let n = count / 4; n--; ) gathered[n] = { n };
        let sum = 0;
        for (let n = 0; n < count; n++) if (((thinned[n] = { n }), n >= 100)) (sum += thinned[n - 100].n), delete thinned[n - 100];
        console.log(gathered.every((o, n) => o.n === n), sum);`,
      });
      await build(cwd, "main.mjs", without, { BUN_STATIC_LOWER_HEAP: "0.01" });
      expect(await run(cwd, ["./main"])).toBe("true 1999799005050");
    },
    600_000,
  );

  test.concurrent(
    "moves cells unnoticed",
    async () => {
      using cwd = tempDir("bun-static-upper", {});
      const source = join(import.meta.dir, "moving/holders.mjs");
      await run(cwd, [bunExe(), CLI, source, "-o", "main", "--without=inference", "--check"], {
        BUN_STATIC_UPPER_HEAP: "soon",
      });
      for (const args of [[], ["engine"]])
        for (const seed of ["1", "6"])
          expect(await run(cwd, ["./main", ...args], { BUN_STATIC_UPPER_SEED: seed, BUN_STATIC_STRESS: seed })).toBe(
            await run(cwd, [bunExe(), source, ...args]),
          );
    },
    600_000,
  );

  test.concurrent(
    "makes no new peak by moving much, or more than there is memory for",
    async () => {
      using cwd = tempDir("bun-static-upper", {});
      await build(cwd, sourceOf("evicts"), "inference", { BUN_STATIC_LOWER_HEAP: "6" });
      const peaks = async (count: string, variables = {}) =>
        (await run(cwd, ["./main", count], variables)).split(" ").map(Number);
      const limit = (await peaks("1.5e6"))[0] + 80;
      expect((await peaks("1.5e6", { BUN_STATIC_MEMORY_MB: String(limit) }))[1]).toBeLessThan(limit);
      const [before, after] = await peaks("3e6");
      expect(after).toBeLessThan(1.1 * before);
    },
    600_000,
  );

  test.concurrent(
    "moves what is left of a burst",
    async () => {
      using cwd = tempDir("bun-static-upper", {});
      await build(cwd, sourceOf("burst"), "inference", { BUN_STATIC_LOWER_HEAP: "6" });
      expect(await run(cwd, ["./main", "6e5"])).toBe("true true");
      await run(cwd, [bunExe(), CLI, sourceOf("burst"), "-o", "main", "--without=inference", "--check"], {
        BUN_STATIC_LOWER_HEAP: "1",
      });
      for (const BUN_STATIC_STRESS of ["2x100", "3x100"])
        expect(await run(cwd, ["./main", "3000"], { BUN_STATIC_STRESS })).toStartWith("true");
    },
    600_000,
  );

  test.concurrent.each(MODES)(
    "has symbols, without %s",
    async without => {
      using cwd = tempDir("bun-static-upper", {});
      const source = join(import.meta.dir, "outside/symbols.mjs");
      await build(cwd, source, without, { BUN_STATIC_LOWER_HEAP: "6", BUN_STATIC_ACT_LARGE: "1" });
      expect(await run(cwd, ["./main", "400000"])).toBe(await run(cwd, [bunExe(), source, "400000"]));
    },
    600_000,
  );

  test.concurrent(
    "ends the request of a response that has been dropped",
    async () => {
      using cwd = tempDir("bun-static-upper", {});
      let aborted = 0;
      using server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(request) {
          if (request.url.endsWith("aborted")) return new Response(`${aborted}`);
          request.signal.onabort = () => aborted++;
          return new Response(new ReadableStream({ start: body => body.enqueue(new Uint8Array(1 << 20)) }));
        },
      });
      await build(cwd, sourceOf("dropped"), "inference", { BUN_STATIC_LOWER_HEAP: "0.01" });
      expect(await run(cwd, ["./main", "1000", server.url.href])).toBe("1 1000");
    },
    600_000,
  );

  test.concurrent(
    "does not count the room of the shapes as used",
    async () => {
      using cwd = tempDir("bun-static-upper", {
        "main.js": `
          const all = Array.from({ length: 2e4 * process.argv.length }, (_, n) => "text " + n);
          const { arrayBuffers, heapUsed } = (Bun.gc(true), process.memoryUsage());
          console.log(all.at(-1), arrayBuffers < 2e7, heapUsed < 2e7);`,
      });
      await build(cwd, "main.js", "inference", { BUN_STATIC_LOWER_HEAP: "0.01" });
      expect(await run(cwd, ["./main"])).toBe("text 39999 true true");
    },
    600_000,
  );

  test.concurrent.each(MODES)(
    "has room for long lists of arguments near its end, without %s",
    async without => {
      using cwd = tempDir("bun-static-upper", {});
      await build(cwd, sourceOf("lists"), without, { BUN_STATIC_UPPER_HEAP: "always" });
      for (const gigabytes of [19, 22.5])
        expect(await run(cwd, ["./main", "8000"], { BUN_STATIC_UPPER_SEED: String(gigabytes * 2 ** 30) })).toBe(
          "8000 RangeError",
        );
    },
    600_000,
  );

  test.concurrent(
    "has methods that are replaced",
    async () => {
      using cwd = tempDir("bun-static-upper", {});
      await build(cwd, sourceOf("methods"), "inference", { BUN_STATIC_LOWER_HEAP: "0.01" });
      expect(await run(cwd, ["./main", "1", "2000"])).toBe(
        await run(cwd, [bunExe(), sourceOf("methods"), "1", "2000"]),
      );
    },
    600_000,
  );

  test.concurrent.each(MODES)(
    "keeps the storage of an emptied queue, without %s",
    async without => {
      using cwd = tempDir("bun-static-upper", {});
      await build(cwd, sourceOf("emptied"), without, { BUN_STATIC_UPPER_HEAP: "always" });
      expect(await run(cwd, ["./main"])).toBe("0 true 7");
    },
    600_000,
  );

  test.concurrent.each(["parts", "inference"])(
    "grows instead of collecting for every few large cells, without %s",
    async without => {
      using cwd = tempDir("bun-static-upper", {});
      // What the switch skips counts as free, as gaps do.
      await build(cwd, sourceOf("gaps"), without, { BUN_STATIC_UPPER_HEAP: "always" });
      const env = { ...bunEnv, BUN_STATIC_UPPER_SEED: String(44e8) };
      async function timeWith(links: string) {
        await using proc = Bun.spawn({ cmd: ["./main", "1", "500", links], cwd: String(cwd), env, stdout: "ignore" });
        expect(await proc.exited).toBe(0);
        return Number(proc.resourceUsage()!.cpuTime.user);
      }
      // Both are in the upper heap, since it depends on the processor how much slower a store is there.
      expect((await timeWith("6e6")) / (await timeWith("0"))).toBeLessThan(3);
    },
    600_000,
  );

  test.concurrent(
    "frees its first large cell",
    async () => {
      using cwd = tempDir("bun-static-upper", {
        "main.js": `
          let list = new Array(3e6 * process.argv.length).fill(0.5);
          setTimeout(() => (list = [list.at(-1)]), 1);
          setTimeout(() => (Bun.gc(true), console.log(list[0], process.memoryUsage().heapUsed < 2e7)), 2);`,
      });
      await build(cwd, "main.js", "inference", { BUN_STATIC_LOWER_HEAP: "8" });
      expect(await run(cwd, ["./main"])).toBe("0.5 true");
    },
    600_000,
  );

  test.concurrent(
    "keeps a symbol whose address lies across two pages",
    async () => {
      using cwd = tempDir("bun-static-upper", {
        "main.js": `
          const table = {}, count = 20000 * process.argv.length;
          for (let n = 0; n < count; n++) table[n * 3] = Symbol("s" + n);
          let last, wrong = 0;
          for (let n = 0; n < 3e6; n++) last = Symbol("other");
          for (let n = 0; n < count; n++) if (table[n * 3].description !== "s" + n) wrong++;
          console.log(wrong, last.description);`,
      });
      await build(cwd, "main.js", "parts", { BUN_STATIC_UPPER_HEAP: "always", BUN_STATIC_ACT_LARGE: "1" });
      expect(await run(cwd, ["./main"])).toBe("0 other");
    },
    600_000,
  );

  // A branch on ARM64 reaches 128 MB, and the cards begin after 216.
  test.each(["127", "160", "213"])(
    "is there for %s MB of code",
    async BUN_STATIC_CODE_MB => {
      using cwd = tempDir("bun-static-upper", {
        "main.mjs": `
          import ${JSON.stringify(MIXED)};
          const symbols = Array.from({ length: process.argv[3] }, () => Symbol());
          console.log(symbols.every((symbol, n) => typeof symbol === "symbol" && symbol !== symbols[n - 1]));`,
      });
      await build(cwd, "main.mjs", "inference", { BUN_STATIC_CODE_MB, BUN_STATIC_LOWER_HEAP: "3" });
      const expected = await run(cwd, [bunExe(), "main.mjs", "5", "0"]);
      // So many symbols fill the room in front of the code.
      for (const limit of ["", "ulimit -v 12000000;"])
        expect(await run(cwd, ["sh", "-c", limit + "./main 5 9e6"])).toBe(expected);
    },
    600_000,
  );

  test.concurrent.each(MODES)(
    "may begin at any point, without %s",
    async without => {
      using cwd = tempDir("bun-static-upper", {});
      const expected = await run(cwd, [bunExe(), MIXED, "5"]);
      for (const variables of [{}, { BUN_STATIC_NO_SITES: "1" }])
        for (const room of ["0.01", "3"]) {
          await build(cwd, MIXED, without, { ...variables, BUN_STATIC_LOWER_HEAP: room });
          expect(await run(cwd, ["./main", "5"])).toBe(expected);
        }
    },
    600_000,
  );

  test.concurrent.each(MODES)(
    "may be forced on any program, without %s",
    async without => {
      using cwd = tempDir("bun-static-upper", {
        "main.mjs": `
          import { readFileSync } from "node:fs";
          const all = Array.from({ length: +process.argv[2] }, (_, n) => "text " + n);
          const ends = readFileSync("/proc/self/maps", "latin1").split("\\n").map(line => parseInt(line.split("-")[1], 16));
          console.log(all.at(-1), ends.some(end => end > 2 ** 32 + 2 ** 20 && end < 24 * 2 ** 30));`,
      });
      const runWith = (seed: number, count: string) =>
        run(cwd, ["./main", count], { BUN_STATIC_UPPER_SEED: `${seed}` });
      await build(cwd, "main.mjs", without, { BUN_STATIC_UPPER_HEAP: "always" });
      expect(await run(cwd, ["./main", "1"])).toBe("text 0 true");
      expect([await runWith(0, "1e6"), await runWith(2, "1e6")]).toEqual(["text 999999 false", "text 999999 true"]);
      await build(cwd, MIXED, without, { BUN_STATIC_UPPER_HEAP: "always" });
      const expected = await run(cwd, [bunExe(), MIXED, "5"]);
      for (let seed = 1; seed <= 12; seed++) expect([seed, await runWith(seed, "5")]).toEqual([seed, expected]);
    },
    600_000,
  );
});
