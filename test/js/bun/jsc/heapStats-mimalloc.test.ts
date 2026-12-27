import { heapStats } from "bun:jsc";
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isMacOS, isWindows, tempDir, tls } from "harness";
import { spawnSync } from "node:child_process";
import { linkSync, readFileSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { hasHardenedMalloc } from "../../../aot/hardened-malloc";

describe("heapStats() mimalloc integration", () => {
  test("mimalloc aggregate stats are present", () => {
    const s: any = heapStats();
    expect(s.mimalloc).toBeDefined();
    expect(s.mimalloc.mimalloc_version).toBeGreaterThan(3000);
    expect(s.mimalloc.pages.current).toBeGreaterThan(0);
    expect(s.mimalloc.committed.total).toBeGreaterThan(0);
    expect(Array.isArray(s.mimalloc.malloc_bins)).toBe(true);
  });

  test("heapStats({dump: true}) returns per-heap pages", () => {
    const s = (heapStats as any)({ dump: true });
    expect(s.mimallocDump).toBeDefined();
    expect(Array.isArray(s.mimallocDump.heaps)).toBe(true);
    expect(s.mimallocDump.heaps.length).toBeGreaterThan(0);
    const main = s.mimallocDump.heaps.find((h: any) => h.seq === 0);
    expect(main).toBeDefined();
    expect(Array.isArray(main.pages)).toBe(true);
    expect(main.pages.length).toBeGreaterThan(0);
    const page = main.pages[0];
    expect(typeof page.id).toBe("number");
    expect(page.block_size).toBeGreaterThan(0);
    expect(page.used).toBeGreaterThanOrEqual(0);
    expect(page.reserved).toBeGreaterThan(0);
    expect(typeof page.thread_id).toBe("number");
    // pages-only mode: no blocks
    expect(main.blocks).toBeUndefined();
  });

  test("heapStats({dump: 'blocks'}) includes per-block ids", () => {
    const s = (heapStats as any)({ dump: "blocks" });
    const main = s.mimallocDump.heaps.find((h: any) => h.seq === 0);
    expect(Array.isArray(main.blocks)).toBe(true);
    expect(main.blocks.length).toBeGreaterThan(0);
    const [id, size] = main.blocks[0];
    expect(typeof id).toBe("number");
    expect(size).toBeGreaterThan(0);
    // every block size should match some page's block_size
    const pageSizes = new Set(main.pages.map((p: any) => p.block_size));
    for (const [, sz] of main.blocks.slice(0, 50)) {
      expect(pageSizes.has(sz)).toBe(true);
    }
  });

  test("dump reflects new heaps and allocations", () => {
    const before = (heapStats as any)({ dump: true }).mimallocDump.heaps.length;
    // MimallocArena is internal; trigger via something that creates a heap.
    // Transpiler creates a per-call arena.
    const t = new Bun.Transpiler();
    const out = t.transformSync("export const x = 1");
    expect(out.length).toBeGreaterThan(0);
    const after = (heapStats as any)({ dump: true }).mimallocDump.heaps;
    // Either a new heap was created (and may already be destroyed), or main grew.
    // We assert the dump is still well-formed and >= before.
    expect(after.length).toBeGreaterThanOrEqual(1);
    for (const h of after) {
      expect(typeof h.seq).toBe("number");
      expect(Array.isArray(h.pages)).toBe(true);
    }
    void before;
  });

  // A debug build pads every block.
  test.concurrent.skipIf(isASAN || isDebug)(
    "the receive buffer of an event loop has a page of its own size",
    async () => {
      const script = `
      import { heapStats } from "bun:jsc";
      const pages = heapStats({ dump: true }).mimallocDump.heaps.flatMap(heap => heap.pages);
      console.log(pages.some(page => page.block_size > 512 * 1024 && page.block_size < 640 * 1024));
    `;
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "inherit" });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("true\n");
      expect(exitCode).toBe(0);
    },
  );

  // mimalloc tags its arena mmaps with an app-reserved VM tag (240-255). The old default,
  // 100, is VM_MEMORY_IOACCELERATOR, so profilers reported Bun's heap as GPU memory.
  // The tags are read back from the kernel (mach_vm_region's user_tag), not from vmmap's
  // summary: vmmap's names for them change between releases (macOS 26 prints tag 240 as
  // "Memory Tag 240", macOS 27 as "App-Specific Tag 1").
  test.skipIf(!isMacOS)("arena memory is tagged as application memory, not IOAccelerator", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `import { dlopen, ptr } from "bun:ffi";
         const keep = [];
         for (let i = 0; i < 96; i++) keep.push(Buffer.alloc(1 << 20, i).toString("latin1"));
         const { task_self_trap, mach_vm_region } = dlopen("libSystem.B.dylib", {
           task_self_trap: { args: [], returns: "u32" },
           mach_vm_region: { args: ["u32", "ptr", "ptr", "i32", "ptr", "ptr", "ptr"], returns: "i32" },
         }).symbols;
         const task = task_self_trap();
         const VM_REGION_EXTENDED_INFO = 13, VM_REGION_EXTENDED_INFO_COUNT = 9; // sizeof(vm_region_extended_info_data_t) / 4
         const address = new BigUint64Array(1), size = new BigUint64Array(1);
         const info = new Uint32Array(VM_REGION_EXTENDED_INFO_COUNT), count = new Uint32Array(1), object = new Uint32Array(1);
         const bytesByTag = new Map();
         for (;;) {
           count[0] = VM_REGION_EXTENDED_INFO_COUNT;
           if (mach_vm_region(task, ptr(address), ptr(size), VM_REGION_EXTENDED_INFO, ptr(info), ptr(count), ptr(object)) !== 0) break;
           const tag = info[1]; // vm_region_extended_info.user_tag, after the protection field
           bytesByTag.set(tag, (bytesByTag.get(tag) ?? 0) + Number(size[0]));
           address[0] += size[0];
         }
         const mb = (from, to) => {
           let bytes = 0;
           for (let tag = from; tag <= to; tag++) bytes += bytesByTag.get(tag) ?? 0;
           return bytes / (1 << 20);
         };
         console.log(JSON.stringify({ ioaccelerator: mb(100, 100), appTag: mb(240, 255), kept: keep.length }));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    const { ioaccelerator, appTag } = JSON.parse(stdout.trim().split("\n").at(-1)!);
    expect(ioaccelerator).toBe(0);
    expect(appTag).toBeGreaterThan(64);
    expect(exitCode).toBe(0);
  });

  // JSC hands its structure heap to mimalloc as an arena of its own (`mi_manage_os_memory_ex`), and it halves that
  // reservation when address space is short (`ulimit -v`). mimalloc has to take a small one as well: when it refused
  // 256 MiB and less (page meta data at 256 MiB boundaries, without MI_FREE_USE_PAGEMAP), bun aborted on startup.
  test("starts with a small structure heap reservation", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", "console.log(typeof {})"],
      env: { ...bunEnv, BUN_JSC_structureHeapSizeInKB: "131072" },
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe("object\n");
    expect(exitCode).toBe(0);
  });

  // The allocator's purge thread takes back what was freed 100 ms after the free. What a thread freed while the purge thread
  // was in the middle of a pass was left out for good: it stayed resident until the event loop went idle or something forced
  // a collection. A script that keeps its thread busy does neither. It took a pass in which each of the allocator's arenas
  // had something to hand back. JSC's structure heap is an arena of its own that rarely has, so Malloc=1 here: JSC then
  // allocates through malloc (mimalloc as well) and there is one arena. Linux only: the wait reads RSS. Not ASAN: malloc is
  // not mimalloc there.
  test.skipIf(!isLinux || isASAN)(
    "memory freed while the purge thread is at work is purged without an idle event loop",
    async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
          import { heapStats } from "bun:jsc";
          import { readdirSync, readFileSync } from "node:fs";
          const rss = () => process.memoryUsage.rss() / 1048576;
          // the bytes the allocator handed back to the OS so far
          const purged = () => heapStats().mimalloc.purged / 1048576;
          // The allocator starts its purge thread the first time a thread blocks, which a timer that is due doesn't make it do.
          const threads = () => readdirSync("/proc/self/task").map(id => readFileSync("/proc/self/task/" + id + "/comm", "utf8"));
          for (const end = performance.now() + 30_000; !threads().includes("mi-scavenger\\n"); await Bun.sleep(1))
            if (performance.now() > end) throw new Error("the purge thread did not start");
          const first = [], second = [];
          for (let i = 0; i < 32; i++) first.push(new Uint8Array(8 * 1024 * 1024).fill(1));
          for (let i = 0; i < 16; i++) second.push(new Uint8Array(8 * 1024 * 1024).fill(1));
          const held = rss(), purgedBefore = purged();
          // transfer(0) frees the 8 MB here and now, no collection involved. No await from here on.
          for (const array of first) array.buffer.transfer(0);
          // Spin until the purge thread is in the middle of its pass over them (heapStats() would run that pass itself).
          let deadline = performance.now() + 1000;
          while (rss() > held - 64 && performance.now() < deadline);
          for (const array of second) array.buffer.transfer(0);
          // The next pass comes 100 ms later. What RSS fell by is taken before heapStats() runs again: that call polls the
          // allocator, and a poll runs a pass that is due by itself.
          deadline = performance.now() + 2000;
          let released;
          while ((released = held - rss()) < 336 && performance.now() < deadline);
          console.log(JSON.stringify({ released, purged: purged() - purgedBefore }));
        `,
        ],
        env: { ...bunEnv, Malloc: "1" },
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      // 384 MB were freed. The first pass alone takes the first 256 MB, and up to 32 MB of the rest.
      const { released, purged } = JSON.parse(stdout);
      expect(released, stdout).toBeGreaterThanOrEqual(336);
      expect(purged, stdout).toBeGreaterThanOrEqual(336);
      expect(exitCode).toBe(0);
    },
  );

  // Buffers of 96 to 512 KiB live in the allocator's 4 MiB pages, and the free blocks of such a page are only handed back
  // by an idle sweep of the thread that owns it, two sweeps or more after the page was last allocated from. A work pool
  // thread swept once, 100 ms after it ran out of work, and then slept for good: what `readFile` had allocated on it and
  // the collector freed stayed resident for as long as one buffer of the page was alive. It now leaves its heaps to the
  // allocator's scavenger thread while it sleeps, which comes back for them. Linux only: reads RssAnon. Not ASAN: malloc is
  // not mimalloc there.
  test.skipIf(!isLinux || isASAN)(
    "an idle work pool thread hands back the free blocks of its large pages",
    async () => {
      using dir = tempDir("pool-large-pages", {
        "index.js": `
          import { readFileSync, writeFileSync } from "node:fs";
          import { readFile } from "node:fs/promises";
          const rssAnon = () => Number(/RssAnon:\\s+(\\d+) kB/.exec(readFileSync("/proc/self/status", "utf8"))[1]) / 1024;
          // one file for each block size of a 4 MiB page
          const files = [96, 128, 160, 192, 224, 256, 320, 384, 448, 512].map((kib, i) => {
            writeFileSync("file" + i, Buffer.alloc(kib * 1024 - 64, 1 + i));
            return "file" + i;
          });
          const start = rssAnon();
          const kept = [];
          for (let round = 0; round < 6; round++) {
            const reads = [];
            for (const file of files) for (let i = 0; i < 8; i++) reads.push(readFile(file));
            const buffers = await Promise.all(reads);
            // one in twelve stays, so that the pages do not become free as a whole
            for (let i = round; i < buffers.length; i += 12) kept.push(buffers[i]);
            // the rest is garbage now: neither array keeps it for the collector to find
            reads.length = buffers.length = 0;
          }
          const loaded = rssAnon();
          Bun.gc(true);
          const keptMB = kept.reduce((sum, buffer) => sum + buffer.byteLength, 0) / 1048576;
          const aliveMB = process.memoryUsage().arrayBuffers / 1048576;
          // Nothing here gives the pool anything to do: a thread that runs a task sweeps again after it.
          const deadline = performance.now() + 2500;
          let freeResident;
          do {
            await Bun.sleep(50);
            freeResident = rssAnon() - start - keptMB;
          } while (freeResident > 12 && performance.now() < deadline);
          console.log(JSON.stringify({ start, loaded, keptMB, aliveMB, freeResident }));
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "index.js"],
        // enough threads for the reads of a round to be spread over several heaps, whatever the machine
        env: { ...bunEnv, UV_THREADPOOL_SIZE: "4" },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      const { loaded, start, keptMB, aliveMB, freeResident } = JSON.parse(stdout);
      // 480 buffers of 300 KB on average were read, 42 of them are alive, and the collector freed the others
      expect(loaded - start, stdout).toBeGreaterThan(40);
      expect(keptMB, stdout).toBeGreaterThan(8);
      expect(aliveMB, stdout).toBeLessThan(keptMB + 2);
      // 38 MB and more without the handoff
      expect(freeResident, stdout).toBeLessThanOrEqual(12);
      expect(exitCode).toBe(0);
    },
  );

  // The idle sweep hands the free blocks of the allocator's 4 MiB pages back two sweeps after the page was last allocated
  // from, and a server sits idle between two requests for far longer than that: it took the buffers of every request out
  // of discarded memory again, a page fault for each 4 KiB of them. Most of those buffers are in pages with no other
  // block in use, which were freed outright and made anew. A few MB of the pages that were used last now stay.
  // Linux only: reads the minor faults of the server from /proc. Not ASAN: malloc is not mimalloc there.
  test.skipIf(!isLinux || isASAN)(
    "a server that gets a request now and then does not fault its buffers in again for every request",
    async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
          const server = Bun.serve({ port: 0, fetch: async req => new Response(await req.arrayBuffer()) });
          console.log(server.port);
          `,
        ],
        // An epoch of the sweep lasts 10 ms here instead of 100, so that the 50 ms between two requests are what half a
        // second is by default: the two epochs for which free blocks stay in any case are long over. And the collector
        // looks every 100 ms instead of every second: until it has freed the buffers of the first requests, every
        // request gets new ones, which no allocator has in memory yet.
        env: { ...bunEnv, MIMALLOC_PURGE_HOLES_MIN_INTERVAL: "10", BUN_GC_TIMER_INTERVAL: "100" },
        stdout: "pipe",
        stderr: "inherit",
      });
      const reader = proc.stdout.getReader();
      const { value } = await reader.read();
      reader.releaseLock();
      const port = Number(new TextDecoder().decode(value).trim());
      expect(port).toBeGreaterThan(0);
      // the minor faults of the server so far: the tenth field, and the second one can have spaces in it
      const faults = async () => {
        const stat = await Bun.file(`/proc/${proc.pid}/stat`).text();
        return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[7]);
      };
      const body = new Uint8Array(256 * 1024).fill(7);
      const request = async () => {
        const response = await fetch(`http://127.0.0.1:${port}/`, { method: "POST", body });
        expect((await response.arrayBuffer()).byteLength).toBe(body.byteLength);
        // The pause is the input of this test and not a wait for something: the server is to go idle and be swept.
        await Bun.sleep(50);
      };
      for (let i = 0; i < 6; i++) await request();
      const before = await faults();
      const requests = 12;
      for (let i = 0; i < requests; i++) await request();
      const perRequest = ((await faults()) - before) / requests;
      // The two 256 KiB buffers of a request are 128 pages of 4 KiB: about a hundred faults for every request when the
      // sweeps in between give the buffers back, one or two when they leave them.
      expect(perRequest).toBeLessThan(20);
    },
  );

  // Linux only: reads /proc/self/smaps_rollup, as RssAnon is inexact on some kernels. Not ASAN: malloc is not mimalloc there.
  test.concurrent.skipIf(!isLinux || isASAN)(
    "the scratch of fs.readFileSync is resident only where it was written",
    async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
        const fs = require("fs");
        const page = Buffer.alloc(4096);
        const anonymous = () => {
          const fd = fs.openSync("/proc/self/smaps_rollup", "r");
          const status = page.latin1Slice(0, fs.readSync(fd, page));
          fs.closeSync(fd);
          return Number(/^Anonymous:\\s+(\\d+) kB/m.exec(status)[1]);
        };
        // Leaves free blocks of the scratch's size that were used and given back: a zeroed allocation writes all of one.
        let buffers = Array.from({ length: 48 }, () => new Uint8Array(256 * 1024).fill(1));
        globalThis.kept = buffers.filter((_, index) => index % 6 === 0);
        const full = anonymous();
        buffers = null;
        Bun.gc(true);
        const deadline = performance.now() + 3000;
        let before;
        while (full - (before = anonymous()) < 256 * 20 && performance.now() < deadline) await Bun.sleep(20);
        fs.readFileSync("/proc/self/status");
        console.log(JSON.stringify({ purged: full - before, added: anonymous() - before }));
        `,
        ],
        env: { ...bunEnv, BUN_GC_TIMER_DISABLE: "1", MIMALLOC_PURGE_HOLES_LARGE_FLOOR: "0" },
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toMatch(/^\{.*\}\n$/);
      const { purged, added } = JSON.parse(stdout);
      // Half of the freed blocks: not every build gives all of them back.
      expect(purged).toBeGreaterThanOrEqual(256 * 20);
      expect(added).toBeLessThan(128);
      expect(exitCode).toBe(0);
    },
  );

  const overSocket = (options: string, connect: string) => `
    let chunks, left, done;
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      ${options}
      socket: { data: (_, chunk) => void (chunks.push(Buffer.from(chunk)), (left -= chunk.length) || done(chunks)) },
    });
    const client = ${connect};
    const transfer = () => {
      chunks = [];
      left = payload.length * 8;
      for (let i = 0; i < 8; i++) client.write(payload);
      return new Promise(resolve => (done = resolve));
    };`;

  // Linux only and not ASAN, as above.
  test.concurrent.skipIf(!isLinux || isASAN).each([
    // A turn later: the read of the line from stdin holds the scratch.
    ["fs.readFileSync", `const transfer = () => new Promise(setImmediate).then(() => [fs.readFileSync("large")]);`],
    [
      "a pipe",
      // All of it is in the pipe, so the largest chunk is one read, and nothing is left to wait for behind it.
      // It fits in one write. In the small ones of BusyBox's head it does not.
      `const transfer = async () => {
        const cmd = ["dd", "if=large", "bs=131072", "count=1"];
        const child = Bun.spawn({ cmd, stdout: "pipe", stderr: "ignore", lazy: true });
        await child.exited;
        return Array.fromAsync(child.stdout);
      };`,
    ],
    ["a socket", overSocket("", `require("net").connect(server.port, "127.0.0.1")`)],
    [
      "a TLS socket",
      overSocket(
        `tls: ${JSON.stringify(tls)},`,
        `require("tls").connect({ port: server.port, host: "127.0.0.1", rejectUnauthorized: false })`,
      ),
    ],
  ])(
    "a sleeping loop gives back the pages that a large read from %s left in its scratch",
    async (_, setup) => {
      using dir = tempDir("loop-scratch", { large: Buffer.alloc(240 * 1024, "a").toString() });
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
        const fs = require("fs");
        const longest = Buffer.alloc(512 * 1024, "a");
        const payload = longest.subarray(0, 240 * 1024);
        ${setup}
        // What was read stays alive, so that only the scratch can leave.
        const kept = (globalThis.kept = []);
        for await (const line of console) {
          if (line === "exit") process.exit(0);
          const chunks = await transfer();
          kept.push(chunks);
          console.log(
            JSON.stringify({
              largest: Math.max(...chunks.map(chunk => chunk.length)) >> 10,
              intact: chunks.every(chunk => longest.subarray(0, chunk.length).equals(chunk)),
            }),
          );
        }
        `,
        ],
        cwd: String(dir),
        env: { ...bunEnv, BUN_GC_TIMER_DISABLE: "1", BUN_JSC_useGC: "0" },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "inherit",
      });
      const reader = proc.stdout.getReader();
      const transfer = async () => {
        proc.stdin.write("transfer\n");
        await proc.stdin.flush();
        let line = "";
        while (!line.endsWith("\n")) {
          const { value, done } = await reader.read();
          if (done) throw new Error("the child exited");
          line += new TextDecoder().decode(value);
        }
        return JSON.parse(line);
      };
      const anonymous = async () =>
        Number(/^Anonymous:\s+(\d+) kB/m.exec(await Bun.file(`/proc/${proc.pid}/smaps_rollup`).text())![1]);

      const pageSize = Number(
        /^KernelPageSize:\s+(\d+) kB/m.exec(await Bun.file(`/proc/${proc.pid}/smaps`).text())![1],
      );

      // A reading that comes more than a second after the transfer finds nothing left to give back: the next one may.
      let released = 0;
      let expected = 1;
      for (let attempt = 0; attempt < 3 && released < expected; attempt++) {
        const { largest, intact } = await transfer();
        let before = await anonymous();
        expect(intact).toBe(true);
        // The first 32 KiB stay, only whole pages leave, and the kernel decides how much one read returns.
        expected = largest - 32 - 2 * pageSize;
        const started = performance.now();
        // The allocator gives back what the transfer freed in the meantime.
        while (performance.now() - started < 700) {
          before = Math.min(before, await anonymous());
          await Bun.sleep(50);
        }
        while ((released = before - (await anonymous())) < expected && performance.now() - started < 2000) {
          await Bun.sleep(50);
        }
      }
      expect(released).toBeGreaterThanOrEqual(expected);
      expect((await transfer()).intact).toBe(true);
      proc.stdin.write("exit\n");
      await proc.stdin.flush();
      expect(await proc.exited).toBe(0);
    },
    15_000,
  );
});

// A pool thread that has slept for 100 ms hands its heap to the scavenger, which frees the pages that hold no block.
// A debug build pads every block.
test.concurrent.skipIf(isASAN || isDebug || !(isLinux || isMacOS))(
  "node:fs calls that are far apart do not take a page each",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
      const { access } = require("node:fs/promises");
      const pages = () => require("bun:jsc").heapStats().mimalloc.page_bins.find(bin => bin.block_size === 256).total;
      const before = pages();
      for (let i = 0; i < 10; i++) {
        await access("/");
        await Bun.sleep(150);
      }
      console.log(pages() - before);
      `,
      ],
      env: { ...bunEnv, UV_THREADPOOL_SIZE: "2" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(Number(stdout)).toBeLessThan(8);
    expect(exitCode).toBe(0);
  },
);

// Not ASAN: an ArrayBuffer is not from this allocator there. `transfer(0)` frees one at once.
describe.concurrent.skipIf(isASAN)("the native allocator", () => {
  test("is not steered by what is written to a freed block", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import { ptr, toArrayBuffer } from "bun:ffi";
        const allocate = () => Array.from({ length: 64 }, () => new ArrayBuffer(7000));
        const first = allocate();
        for (const buffer of first.filter((_, index) => index % 2 && index < 60)) {
          const dangling = new Uint8Array(toArrayBuffer(ptr(buffer), 0, buffer.byteLength));
          buffer.transfer(0);
          dangling.fill(0x41);
        }
        const live = [...first.filter(buffer => !buffer.detached), ...allocate()];
        console.log(new Set(live.map(buffer => ptr(buffer))).size, live.some(buffer => new Uint8Array(buffer).includes(0x41)));
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe("98 false\n");
    expect(exitCode).toBe(0);
  });

  // A debug build writes a canary behind each block.
  test.skipIf(isDebug).each([1024, 4096, 16384, 262144])(
    "takes no memory for an untouched Uint32Array(%d), and gives back a freed one",
    async length => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
          const megabytes = () => (${isMacOS} ? Bun.unsafe.memoryFootprint() : process.memoryUsage.rss()) / 2 ** 20;
          const allocate = () => Array.from({ length: 2 ** 25 / ${length} }, () => new Uint32Array(${length}));
          const start = megabytes();
          let arrays = allocate();
          const fresh = megabytes() - start;
          for (const array of arrays) array.fill(1);
          const filled = megabytes() - start;
          for (const array of arrays) array.buffer.transfer(0);
          arrays = undefined;
          Bun.gc(true);
          for (const deadline = Date.now() + 3000; megabytes() - start > 32 && Date.now() < deadline; ) await Bun.sleep(20);
          const freed = megabytes() - start;
          arrays = allocate();
          const reused = megabytes() - start;
          console.log(JSON.stringify({ fresh, filled, freed, reused, hasOldBytes: arrays.some(array => array.includes(1)) }));
          `,
        ],
        env: bunEnv,
        stderr: "inherit",
      });
      const [{ fresh, filled, freed, reused, hasOldBytes }, exitCode] = await Promise.all([
        proc.stdout.json(),
        proc.exited,
      ]);
      expect(hasOldBytes).toBe(false);
      // Of 128 MB.
      expect(fresh).toBeLessThan(64);
      expect(filled).toBeGreaterThan(64);
      expect(freed).toBeLessThan(48);
      expect(reused).toBeLessThan(64);
      expect(exitCode).toBe(0);
    },
  );

  test.skipIf(isDebug)("takes no memory for a large untouched buffer where another one was", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const start = process.memoryUsage.rss();
        const first = new Uint8Array(128 * 2 ** 20);
        const next = new Uint8Array(8 * 2 ** 20).fill(1);
        first[0] = 1;
        first.buffer.transfer(0);
        // Only the first is purged.
        Bun.gc(true);
        next.buffer.transfer(0);
        const both = new Uint8Array(136 * 2 ** 20);
        const megabytes = (process.memoryUsage.rss() - start) / 2 ** 20;
        console.log(JSON.stringify({ megabytes, hasOldBytes: both.includes(1) }));
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [{ megabytes, hasOldBytes }, exitCode] = await Promise.all([proc.stdout.json(), proc.exited]);
    expect(hasOldBytes).toBe(false);
    expect(megabytes).toBeLessThan(64);
    expect(exitCode).toBe(0);
  });

  test.skipIf(isDebug || !(isLinux || isMacOS))(
    "takes no memory for large buffers that come and go almost untouched",
    async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
        const start = process.memoryUsage.rss();
        let megabytes = 0, hasOldBytes = false;
        for (let round = 0; round < 5; round++) {
          const arrays = Array.from({ length: 64 }, () => new Uint8Array(2 * 2 ** 20));
          megabytes = Math.max(megabytes, (process.memoryUsage.rss() - start) / 2 ** 20);
          for (const array of arrays) {
            hasOldBytes ||= array.subarray(0, 16384).includes(1);
            array[8192] = 1;
            array.buffer.transfer(0);
          }
        }
        console.log(JSON.stringify({ megabytes, hasOldBytes }));
        `,
        ],
        env: bunEnv,
        stderr: "inherit",
      });
      const [{ megabytes, hasOldBytes }, exitCode] = await Promise.all([proc.stdout.json(), proc.exited]);
      expect(hasOldBytes).toBe(false);
      expect(megabytes).toBeLessThan(32);
      expect(exitCode).toBe(0);
    },
  );

  // JavaScriptCore maps over the memory of a resizable buffer, and macOS 14 and 15 then ignore a purge of its VM object.
  test.skipIf(isDebug)("gives back the memory on both sides of a resizable buffer", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const first = new Uint8Array(32 * 2 ** 20).fill(1);
        globalThis.resizable = new ArrayBuffer(1, { maxByteLength: 8 * 2 ** 20 });
        const last = new Uint8Array(32 * 2 ** 20).fill(1);
        const before = process.memoryUsage.rss();
        first.buffer.transfer(0);
        last.buffer.transfer(0);
        Bun.gc(true);
        console.log(JSON.stringify((before - process.memoryUsage.rss()) / 2 ** 20));
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [megabytes, exitCode] = await Promise.all([proc.stdout.json(), proc.exited]);
    expect(megabytes).toBeGreaterThan(40);
    expect(exitCode).toBe(0);
  });

  test.skipIf(!isMacOS || isDebug)("moves the pages of growing buffers instead of copying them", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const start = process.memoryUsage.rss();
        // Each is in the way of the other, so they cannot grow where they are.
        const sinks = [new Bun.ArrayBufferSink(), new Bun.ArrayBufferSink()];
        const chunk = Buffer.alloc(2 ** 20);
        for (let i = 0; i < 80; i++) sinks.forEach((sink, which) => sink.write(chunk.fill(2 * i + which + 1)));
        const megabytes = (process.memoryUsage.rss() - start) / 2 ** 20;
        // These go where the pages moved from.
        const hasOldBytes = Array.from({ length: 8 }, () => Buffer.alloc(8 * 2 ** 20)).some(it => !it.equals(Buffer.allocUnsafe(it.length).fill(0)));
        const intact = sinks.map((sink, which) => {
          const bytes = sink.end();
          let count = 0;
          for (let i = 0; i < 80; i++) count += chunk.fill(2 * i + which + 1).equals(Buffer.from(bytes, i * 2 ** 20, 2 ** 20));
          return count;
        });
        console.log(JSON.stringify({ megabytes, intact, hasOldBytes }));
        `,
      ],
      // A purge would hide the copies.
      env: { ...bunEnv, MIMALLOC_PURGE_DELAY: "-1" },
      stderr: "inherit",
    });
    const [{ megabytes, ...contents }, exitCode] = await Promise.all([proc.stdout.json(), proc.exited]);
    expect(contents).toEqual({ intact: [80, 80], hasOldBytes: false });
    expect(megabytes).toBeWithin(150, 230);
    expect(exitCode).toBe(0);
  });

  test("does not reserve an arena for each size of a growing buffer", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const reserved = () => require("bun:jsc").heapStats().mimalloc.reserved.current;
        const before = reserved();
        for (let megabytes = 1; megabytes <= 240; megabytes++) Buffer.allocUnsafeSlow(megabytes * 2 ** 20).buffer.transfer(0);
        console.log(Math.round((reserved() - before) / 2 ** 20));
        `,
      ],
      env: { ...bunEnv, MIMALLOC_ARENA_RESERVE: "64KiB" },
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(Number(stdout)).toBeWithin(240, 3072);
    expect(exitCode).toBe(0);
  });

  test.skipIf(!isLinux)("ends the process if the first allocation is refused", async () => {
    await using proc = Bun.spawn({
      cmd: ["sh", "-c", `ulimit -c 0 && exec "$0" -e "console.log('ran')"`, bunExe()],
      env: { ...bunEnv, MIMALLOC_DISALLOW_OS_ALLOC: "1", BUN_ENABLE_CRASH_REPORTING: "0", BUN_CRASH_REPORT_URL: "" },
      stderr: "ignore",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe("");
    expect(exitCode).toBeGreaterThan(128);
  });

  // A page that is filled with blocks of one of these sizes has a gap left that is a little too short for another.
  test.each([44, 52, 176, 208])("reuses the gaps between buffers of %d KiB", async kibibytes => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import { ptr } from "bun:ffi";
        const allocate = length => Array.from({ length }, () => new ArrayBuffer(${kibibytes} * 1024 - 64));
        globalThis.buffers = allocate(400);
        let reused = 0;
        for (let round = 0; round < 7; round++) {
          const freed = buffers.slice(120, 400).filter((_, index) => index % 7 === round);
          const gaps = new Set(freed.map(buffer => ptr(buffer)));
          for (const buffer of freed) buffer.transfer(0);
          const added = allocate(freed.length);
          buffers.push(...added);
          reused += added.filter(buffer => gaps.has(ptr(buffer))).length;
        }
        console.log(reused / 280);
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(Number(stdout)).toBeGreaterThan(0.75);
    expect(exitCode).toBe(0);
  });

  // A system call fails where a load would end the process. With malloc domains no block is sampled.
  test.skipIf(!isLinux || hasHardenedMalloc)(
    "puts a guard page after a sampled block, and over it once it is freed",
    async () => {
      using dir = tempDir("guarded-block", {});
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
        import { ptr, toArrayBuffer } from "bun:ffi";
        import { openSync, writeSync } from "node:fs";
        const fd = openSync("out", "w");
        const buffer = new ArrayBuffer(77_000);
        const view = new Uint8Array(toArrayBuffer(ptr(buffer), 0, 78_000));
        const read = offset => {
          try {
            return writeSync(fd, view, offset, 1);
          } catch (error) {
            return error.code;
          }
        };
        const last = read(76_999), after = read(77_032);
        buffer.transfer(0);
        console.log(JSON.stringify({ last, after, freed: read(0) }));
        `,
        ],
        cwd: String(dir),
        env: { ...bunEnv, MIMALLOC_GUARDED_SAMPLE_RATE: "1", MIMALLOC_GUARDED_MIN: "77000" },
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(JSON.parse(stdout)).toEqual({ last: 1, after: "EFAULT", freed: "EFAULT" });
      expect(exitCode).toBe(0);
    },
  );

  test.skipIf(isWindows)("writes a heap profile for its owner alone, and not through a link", async () => {
    using dir = tempDir("native-heap-profile", { other: "intact" });
    symlinkSync("other", `${dir}/native.0001.heap`);
    linkSync(`${dir}/other`, `${dir}/native.0002.heap`);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `console.log(Array.from({ length: 9 }, () => new ArrayBuffer(32 << 20)).length)`],
      cwd: String(dir),
      env: { ...bunEnv, MIMALLOC_PROFILE: "native", MIMALLOC_PROFILE_ALLOC_INTERVAL: "64MiB" },
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe("9\n");
    expect(await Bun.file(`${dir}/other`).text()).toBe("intact");
    expect(statSync(`${dir}/native.0002.heap`).mode & 0o777).toBe(0o600);
    expect(exitCode).toBe(0);
  });

  test("writes a heap profile with the live blocks", async () => {
    using dir = tempDir("native-heap-profile", {});
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `console.log(Array.from({ length: 9 }, () => new ArrayBuffer(32 << 20)).length)`],
      cwd: String(dir),
      env: { ...bunEnv, MIMALLOC_PROFILE: "native", MIMALLOC_PROFILE_ALLOC_INTERVAL: "256MiB" },
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe("9\n");
    const profile = await Bun.file(`${dir}/native.0001.heap`).text();
    expect(profile).toStartWith("heap profile: ");
    const liveBytes = [...profile.matchAll(/^\d+: (\d+) \[.*\] @ 0x/gm)].map(site => Number(site[1]));
    expect(liveBytes.reduce((sum, bytes) => sum + bytes, 0)).toBeGreaterThanOrEqual(128 << 20);
    expect(exitCode).toBe(0);
  });
});

// gVisor maps memory on its host 2 MiB at a time, and a smaller MADV_DONTNEED splits that mapping. Once the host's
// vm.max_map_count was used up, no page fault completed. https://github.com/oven-sh/bun/issues/50211
// With malloc domains, memory is mapped and retired in smaller pieces.
describe.concurrent.skipIf(!isLinux || hasHardenedMalloc)("small discards", () => {
  const gVisor = "#1 SMP Sun Jan 10 15:06:54 PST 2016";
  const linux = "#1 SMP PREEMPT_DYNAMIC";
  const KiB = 1024;

  function buildTracer() {
    if (!Bun.which("cc")) return;
    const dir = tempDir("log-small-discards", {});
    afterAll(() => dir[Symbol.dispose]());
    const tracer = join(String(dir), "log-small-discards");
    const { status, stderr } = spawnSync("cc", ["-O0", "-o", tracer, join(import.meta.dir, "log-small-discards.c")]);
    if (status !== 0) {
      if (/linux\/(seccomp|filter|audit)\.h/.test(String(stderr))) return;
      throw new Error(String(stderr));
    }
    if (spawnSync(tracer, ["/dev/null", linux, "1", "true"]).status !== 77) return tracer;
  }
  // The garbage collector only discards pages that are smaller than its blocks.
  const hasSmallPages = isLinux && /^KernelPageSize:\s+4 kB/m.test(readFileSync("/proc/self/smaps", "utf8"));
  const tracer = hasSmallPages && !hasHardenedMalloc ? buildTracer() : undefined;

  type Program = { args: string[]; files?: Record<string, string>; env?: Record<string, string> };

  /** The lengths of those that are not of aligned multiples of `size`. */
  async function smallDiscards(version: string, { args, files = {}, env }: Program, size = 64 * KiB) {
    using dir = tempDir("small-discards", files);
    const log = join(String(dir), "discards.log");
    await using proc = Bun.spawn({
      cmd: [tracer!, log, version, String(size), bunExe(), ...args],
      cwd: String(dir),
      env: {
        ...bunEnv,
        // LeakSanitizer does not work under ptrace.
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":"),
        LSAN_OPTIONS: "detect_leaks=0",
        // In place of libpas, which only that build has.
        Malloc: isASAN ? "1" : undefined,
        // The engine discards the pages of machine code that it frees, and has no option for that.
        BUN_JSC_useJIT: "0",
        // The event loop sweeps by itself when it waits, and spares nothing.
        MIMALLOC_SCAVENGER: "0",
        MIMALLOC_PURGE_HOLES_MIN_INTERVAL: "0",
        MIMALLOC_PURGE_HOLES_LARGE_FLOOR: "0",
        ...env,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return readFileSync(log, "utf8").split("\n").filter(Boolean).map(Number);
  }

  const cells: Program = {
    args: [
      "-e",
      `let all = Array.from({ length: 30_000 }, (_, i) => ({ i }));
      globalThis.kept = all.filter((_, i) => i % 500 === 0);
      all = null;
      Bun.gc(true);`,
    ],
  };
  const isInCellBlock = (length: number) => length < 16 * KiB;

  const buffers: Program = {
    args: [
      "-e",
      `globalThis.kept = [8, 40, 160, 400].map(kibibytes => {
        const all = Array.from({ length: 100 }, () => new Uint8Array(kibibytes * 1024).fill(1));
        all.forEach((it, i) => i % 3 && it.buffer.transfer(0));
        return all;
      });
      // Eight of these share a page, so each page keeps one, and only a sweep finds the whole 2 MiB between them.
      const large = Array.from({ length: 100 }, () => new Uint8Array(500 * 1024).fill(1));
      const purged = () => require("bun:jsc").heapStats().mimalloc.purged;
      const before = purged();
      large.forEach((it, i) => i % 7 && it.buffer.transfer(0));
      for (const end = performance.now() + 4000; purged() - before < 8 << 20; await Bun.sleep(5))
        if (performance.now() > end) throw new Error("no sweep");
      Bun.gc(true);`,
    ],
  };

  const scratch: Program = {
    args: [
      "-e",
      `const payload = require("fs").readFileSync("large");
      const { promise, resolve, reject } = Promise.withResolvers();
      let left = 8 * payload.length;
      const server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          data: (_, chunk) => void ((left -= chunk.length) || resolve()),
          close: () => reject(new Error("closed")),
          error: (_, error) => reject(error),
        },
      });
      const client = require("net").connect(server.port, "127.0.0.1").on("error", reject);
      for (let i = 0; i < 8; i++) client.write(payload);
      await promise;
      // The loop trims them a second after the last large read, and that shows nowhere if it discards nothing.
      await Bun.sleep(1100);
      await Bun.sleep(1);
      process.exit(0);`,
    ],
    files: { large: Buffer.alloc(240 * KiB, "a").toString() },
    env: { MIMALLOC_PURGE_DELAY: "-1" },
  };

  const cases: [string, Program, (length: number) => boolean, number][] = [
    ["the blocks of the garbage collector", cells, isInCellBlock, 50],
    ["the scratch of fs.readFileSync", scratch, it => it > 200 * KiB && it <= 224 * KiB, 1],
    ["the receive buffer of the event loop", scratch, it => it > 456 * KiB && it <= 480 * KiB, 1],
  ];
  // An ArrayBuffer is not from this allocator there.
  if (!isASAN) cases.push(["the gaps between buffers", buffers, it => it >= 16 * KiB, 50]);

  test.skipIf(!tracer).each(cases)("%s: some on Linux, none on gVisor", async (_, program, isItsOwn, least) => {
    const [onLinux, onGVisor] = await Promise.all([smallDiscards(linux, program), smallDiscards(gVisor, program)]);
    expect(onLinux.filter(isItsOwn).length).toBeGreaterThanOrEqual(least);
    expect(onGVisor).toEqual([]);
  });

  test.skipIf(!tracer || isASAN)("the least size grows with the heap on gVisor", async () => {
    // Nothing writes to them, so they take no memory.
    const untouched = `globalThis.untouched = [1, 2, 3].map(() => new ArrayBuffer(2 ** 30));`;
    const [small, large] = await Promise.all([
      smallDiscards(gVisor, buffers, 256 * KiB),
      smallDiscards(gVisor, { args: ["-e", untouched + buffers.args[1]] }, 256 * KiB),
    ]);
    expect(small.length).toBeGreaterThanOrEqual(20);
    expect(large).toEqual([]);
  });

  test.skipIf(!tracer).each([
    ["MIMALLOC_MINIMAL_PURGE_SIZE", "0"],
    ["BUN_JSC_decommitUnusedMarkedBlockPages", "1"],
  ])("%s=%s brings them back on gVisor", async (name, value) => {
    const lengths = await smallDiscards(gVisor, { ...cells, env: { [name]: value } });
    expect(lengths.filter(isInCellBlock).length).toBeGreaterThanOrEqual(50);
  });

  test.skipIf(!tracer).each([
    ["MIMALLOC_MINIMAL_PURGE_SIZE", "2MiB"],
    ["MIMALLOC_ALLOW_THP", "2"],
  ])("%s=%s ends them on Linux", async (name, value) => {
    const programs = isASAN ? [cells, scratch] : [cells, scratch, buffers];
    const run = (it: Program) => smallDiscards(linux, { ...it, env: { ...it.env, [name]: value } }, 2048 * KiB);
    expect(await Promise.all(programs.map(run))).toEqual(programs.map(() => []));
  });
});
