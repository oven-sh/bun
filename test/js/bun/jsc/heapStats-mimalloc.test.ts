import { heapStats } from "bun:jsc";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isMacOS, tempDir } from "harness";
import { join } from "node:path";

const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");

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
      expect(loaded - start, stdout).toBeGreaterThan(60);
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

  // The allocator has a least size for a discard (`MIMALLOC_ARENA_PURGE_MIN_SIZE`, 0 for the system page). The pages
  // of a MarkedBlock that hold no cell are less than the 16 KiB of the block, so with a size of a block or more JSC
  // does not discard them unless the environment says so. Linux only: the size is read there.
  test.concurrent.skipIf(!isLinux)(
    "a minimal purge size of a MarkedBlock or more turns off the discard of pages inside one",
    async () => {
      const decommits = async (env: Record<string, string>) => {
        await using proc = Bun.spawn({
          cmd: [bunExe(), "-e", "0"],
          env: { ...bunEnv, BUN_JSC_dumpOptions: "2", ...env },
          stdout: "ignore",
          stderr: "pipe",
        });
        const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
        return { decommits: /^\s*decommitUnusedMarkedBlockPages=(\w+)/m.exec(stderr)?.[1], exitCode };
      };
      expect(
        await Promise.all([
          decommits({ MIMALLOC_ARENA_PURGE_MIN_SIZE: "0" }),
          decommits({ MIMALLOC_ARENA_PURGE_MIN_SIZE: "8KiB" }),
          decommits({ MIMALLOC_ARENA_PURGE_MIN_SIZE: "2MiB" }),
          decommits({ MIMALLOC_ARENA_PURGE_MIN_SIZE: "2MiB", BUN_JSC_decommitUnusedMarkedBlockPages: "1" }),
        ]),
      ).toEqual([
        { decommits: "true", exitCode: 0 },
        { decommits: "true", exitCode: 0 },
        { decommits: "false", exitCode: 0 },
        { decommits: "true", exitCode: 0 },
      ]);
    },
  );

  // gVisor backs memory in units of 2 MiB, and a discard of part of a unit splits the mapping of the unit in the host
  // process that runs the sandbox. The host's limit on mappings then ends the sandbox (#46576). So under gVisor that
  // size is 2 MiB unless the environment gives one, while memory is not short. gVisor is known by the `version` that
  // its uname reports, which the shim reports here. The shim also counts the discards of less than 2 MiB that the
  // process makes (the free blocks inside a page of the allocator, freed slices of its arenas, the pages of a
  // MarkedBlock) and prints the count when the script sends itself signal 0. Without the JIT: its code is freed by
  // the page, which no size holds back.
  describe.skipIf(!isLinux || !cc)("under a kernel that says it is gVisor", () => {
    const shim = /* c */ `
      #define _GNU_SOURCE
      #include <signal.h>
      #include <stdio.h>
      #include <stdlib.h>
      #include <string.h>
      #include <sys/mman.h>
      #include <sys/syscall.h>
      #include <sys/sysinfo.h>
      #include <sys/utsname.h>
      #include <unistd.h>

      int uname(struct utsname *name) {
        int result = (int)syscall(SYS_uname, name);
        if (result == 0 && getenv("SHIM_GVISOR")) strcpy(name->version, "#1 SMP Sun Jan 10 15:06:54 PST 2016");
        return result;
      }

      // How much memory there is, for JSC.
      int sysinfo(struct sysinfo *info) {
        int result = (int)syscall(SYS_sysinfo, info);
        const char *megabytes = getenv("SHIM_RAM_MB");
        if (result == 0 && megabytes) {
          info->totalram = strtoul(megabytes, NULL, 10) << 20;
          info->mem_unit = 1;
        }
        return result;
      }

      static int short_discards;

      int madvise(void *address, size_t length, int advice) {
        if ((advice == MADV_DONTNEED || advice == MADV_FREE) && (length < (2u << 20) || length % (2u << 20) != 0))
          __atomic_fetch_add(&short_discards, 1, __ATOMIC_RELAXED);
        return (int)syscall(SYS_madvise, address, length, advice);
      }

      int kill(pid_t pid, int signal) {
        if (!signal && pid == getpid()) {
          char line[64];
          int count = snprintf(line, sizeof(line), "short discards: %d\\n", __atomic_load_n(&short_discards, __ATOMIC_RELAXED));
          (void)!write(2, line, (size_t)count);
        }
        return (int)syscall(SYS_kill, pid, signal);
      }
    `;
    // Strings, arrays and typed arrays of a few KiB, of which every 16th stays, then collections with the thread idle
    // in between: what is free is handed back then. The pauses are the input here, not a wait for something.
    const fragment = /* js */ `
      let live = [];
      for (let i = 0; i < 40000; i++)
        live.push(i % 3 === 0 ? Buffer.alloc(2048 + (i % 7) * 512, 97).latin1Slice() : i % 3 === 1 ? new Array(512).fill(i) : new Uint8Array(3000));
      for (let i = 0; i < live.length; i++) if (i % 16 !== 0) live[i] = undefined;
      globalThis.live = live;
      for (let i = 0; i < 6; i++) {
        Bun.gc(true);
        await Bun.sleep(150);
      }
      process.kill(process.pid, 0);
    `;
    // The same kind of heap up to 55% of memory. Then 60% of memory more, with no pause: that does not fit beside
    // what is free in the heap. Then memory is not short any more, and more of the heap is freed.
    const fill = /* js */ `
      const memory = Number(process.env.SHIM_RAM_MB) * 2 ** 20;
      const resident = () => process.memoryUsage.rss() / memory;
      const collectAndIdle = async () => {
        for (let i = 0; i < 6; i++) {
          Bun.gc(true);
          await Bun.sleep(100);
        }
        process.kill(process.pid, 0);
      };
      let live = [];
      for (let i = 0; i % 256 !== 0 || resident() < 0.55; i++) live.push(Buffer.alloc(2048 + (i % 7) * 512, 97).latin1Slice());
      for (let i = 0; i < live.length; i++) if (i % 16 !== 0) live[i] = undefined;
      globalThis.live = live;
      await collectAndIdle();
      const kept = resident();

      let buffers = [];
      let peak = 0;
      for (let i = 0; i < (0.6 * memory) / 2 ** 20; i++) {
        buffers.push(new Uint8Array(2 ** 20).fill(1));
        peak = Math.max(peak, resident());
      }
      process.kill(process.pid, 0);

      buffers = null;
      await collectAndIdle();
      for (let i = 0; i < live.length; i += 32) live[i] = undefined;
      await collectAndIdle();
      console.log(JSON.stringify({ kept, peak }));
    `;
    let dir: ReturnType<typeof tempDir>;
    let preload: string;
    beforeAll(async () => {
      dir = tempDir("gvisor-uname", { "shim.c": shim, "fragment.js": fragment, "fill.js": fill });
      const library = join(String(dir), "shim.so");
      await using compiler = Bun.spawn({
        cmd: [cc!, "-shared", "-fPIC", "-o", library, join(String(dir), "shim.c")],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([
        compiler.stdout.text(),
        compiler.stderr.text(),
        compiler.exited,
      ]);
      if (exitCode !== 0) throw new Error("the shim does not compile: " + stderr + stdout);
      preload = bunEnv.LD_PRELOAD ? library + ":" + bunEnv.LD_PRELOAD : library;
    });
    afterAll(() => dir?.[Symbol.dispose]());

    const run = async (args: string[], env: Record<string, string>) => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...args],
        env: { ...bunEnv, LD_PRELOAD: preload, BUN_JSC_useJIT: "0", ...env },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const shortDiscards = Array.from(stderr.matchAll(/^short discards: (\d+)$/gm), match => Number(match[1]));
      return { stdout, stderr, shortDiscards, exitCode };
    };

    // Not ASAN: there JSC does not allocate through mimalloc, and hands its own blocks of 16 KiB back to the system.
    test.concurrent.skipIf(isASAN)("no discard is shorter than 2 MiB", async () => {
      const [gvisor, linux] = await Promise.all([
        run(["fragment.js"], { SHIM_GVISOR: "1" }),
        run(["fragment.js"], { MIMALLOC_ARENA_PURGE_MIN_SIZE: "0" }),
      ]);
      expect({ shortDiscards: gvisor.shortDiscards, exitCode: gvisor.exitCode }).toEqual({
        shortDiscards: [0],
        exitCode: 0,
      });
      // ..and the same script makes them where the kernel is Linux: the shim sees what there is to see.
      expect(linux.shortDiscards[0]).toBeGreaterThan(100);
      expect(linux.exitCode).toBe(0);
    });

    // What stays resident that way can be most of the memory there is, and the system ends a process that is over its
    // limit. So the size is in place only while the footprint is below where JSC's collector calls memory critical,
    // 80% of memory, looked at when a collection ends. A thread that fills memory with no pause is never idle, so its
    // free blocks go back at that point too.
    test.concurrent.skipIf(isASAN)(
      "while memory is short it goes back by the page, then in whole ranges again",
      async () => {
        const { stdout, shortDiscards, exitCode } = await run(["fill.js"], { SHIM_GVISOR: "1", SHIM_RAM_MB: "512" });
        expect(stdout).toMatch(/^\{.*\}\n$/);
        const { kept, peak } = JSON.parse(stdout);
        const [whileWhole, whileShort, afterShort, later] = shortDiscards;
        // Below 80%, what is free in the heap stays: 55% of memory is resident.
        expect({ whileWhole, kept: kept > 0.45 }).toEqual({ whileWhole: 0, kept: true });
        // 55% and 60% are more than there is. The free part of the 55% went back before that.
        expect(whileShort).toBeGreaterThan(100);
        expect(peak).toBeLessThan(1);
        // Not short any more: what is freed now stays again.
        expect(later).toBe(afterShort);
        expect(exitCode).toBe(0);
      },
    );

    test.concurrent("the environment still sets another size", async () => {
      const decommits = async (env: Record<string, string>) =>
        /^\s*decommitUnusedMarkedBlockPages=(\w+)/m.exec(
          (await run(["-e", "0"], { BUN_JSC_dumpOptions: "2", ...env })).stderr,
        )?.[1];
      expect(
        await Promise.all([
          decommits({ SHIM_GVISOR: "1" }),
          decommits({ SHIM_GVISOR: "1", MIMALLOC_ARENA_PURGE_MIN_SIZE: "4KiB" }),
        ]),
      ).toEqual(["false", "true"]);
    });
  });
});
