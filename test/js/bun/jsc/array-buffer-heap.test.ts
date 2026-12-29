import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isMacOS, tempDir, tls } from "harness";
import { join } from "path";
import { locksEnvironment } from "../../../aot/hardened";
import { hasHardenedMalloc } from "../../../aot/hardened-malloc";

// Where the allocator places the windows of the domains, of 2 TB each (src/malloc/domain.rs).
const firstWindow = (process.arch === "arm64" ? 38 : 48) * 2 ** 40;
const endOfWindows = firstWindow + 13 * 2 ** 41;

// Where memory comes from in a build with --hardened-malloc=on: which domain. (What becomes of an address later is for the tests of src/malloc. The last two here only see that it is switched on.)
const hasRange = hasHardenedMalloc && !isASAN;
// A debug build needs more addresses than these limits leave, and prints what the allocator refuses and the stack of a crash.
const hasRangeInRelease = hasRange && !isDebug;

// Such a build does not read the variable that lets a test import `bun:internal-for-testing`: each check is a child.
async function run(
  script: string,
  { env = bunEnv, before = [] as string[], timeout = undefined as number | undefined } = {},
) {
  await using proc = Bun.spawn({
    cmd: [...before, bunExe(), "--expose-internals", "-e", script],
    env,
    stdout: "pipe",
    stderr: "pipe",
    timeout,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

const prints = (value: unknown) => ({ stdout: JSON.stringify(value), stderr: "", exitCode: 0 });

const sizes = [1, 8, 48, 96, 208, 512, 1000, 1001, 4096, 16384, 70_000, 1 << 20, 5 << 20];

const report = `
  const { dedicatedByteRange } = require("bun:internal-for-testing");
  const made = [new ArrayBuffer(64), new Uint8Array(8), Buffer.alloc(5000), new ArrayBuffer(3 << 20)];
  for (const bytes of made) new Uint8Array(bytes.buffer ?? bytes).fill(1);
  console.log(JSON.stringify({
    inside: made.map(bytes => dedicatedByteRange.containsBytesOf(bytes)),
  }));
`;

describe.concurrent("the heap of ArrayBuffer bytes", () => {
  test("the constructors, from, slice, transfer, Buffer's allocators and structuredClone allocate from it", async () => {
    const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const makers = {
        "new ArrayBuffer": n => new ArrayBuffer(n),
        "resizable ArrayBuffer": n => new ArrayBuffer(n, { maxByteLength: n * 2 }),
        "new SharedArrayBuffer": n => new SharedArrayBuffer(n),
        "new Uint8Array": n => new Uint8Array(n),
        "new Float64Array": n => new Float64Array(n),
        "Uint8Array.from": n => Uint8Array.from({ length: n }),
        "Uint8Array#slice": n => new Uint8Array(n).slice(),
        "ArrayBuffer#slice": n => new ArrayBuffer(n).slice(0),
        "ArrayBuffer#transfer": n => new ArrayBuffer(n).transfer(n * 2),
        "Buffer.alloc": n => Buffer.alloc(n),
        "Buffer.allocUnsafe": n => Buffer.allocUnsafe(n),
        "Buffer.allocUnsafeSlow": n => Buffer.allocUnsafeSlow(n),
        "Buffer.concat": n => Buffer.concat([Buffer.alloc(n), Buffer.alloc(1)]),
        "structuredClone": n => structuredClone(new Uint8Array(n)),
      };
      const inside = {};
      for (const name in makers)
        inside[name] = ${JSON.stringify(sizes)}.filter(size => dedicatedByteRange.containsBytesOf(makers[name](size)));
      console.log(JSON.stringify(inside));
    `;
    const { stdout, ...rest } = await run(script);
    const inside: Record<string, number[]> = JSON.parse(stdout);
    expect(Object.keys(inside).length).toBe(14);
    expect(inside).toEqual(Object.fromEntries(Object.keys(inside).map(name => [name, hasRange ? sizes : []])));
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
  });

  test("a resizable ArrayBuffer stays in it when it grows", async () => {
    const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const buffer = new ArrayBuffer(1000, { maxByteLength: 8 << 20 });
      buffer.resize(8 << 20);
      new Uint8Array(buffer).fill(7);
      console.log(JSON.stringify(dedicatedByteRange.containsBytesOf(buffer)));
    `;
    expect(await run(script)).toEqual(prints(hasRange));
  });

  test("native allocators do not allocate from it, also not what a collection freed", async () => {
    const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const inside = ${JSON.stringify(sizes)}.filter(size => dedicatedByteRange.containsNativeBlockOfSize(size));
      for (const size of [48, 208, 1024, 4096]) {
        (() => {
          const buffers = [];
          for (let i = 0; i < 2000; i++) buffers.push(new ArrayBuffer(size));
        })();
        Bun.gc(true);
        for (let i = 0; i < 2000; i++) if (dedicatedByteRange.containsNativeBlockOfSize(size)) inside.push(size);
      }
      console.log(JSON.stringify(inside));
    `;
    expect(await run(script)).toEqual(prints([]));
  });

  test("buffers made in a Worker that ended stay usable", async () => {
    const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const worker = new Worker(\`data:text/javascript,
        const buffers = [64, 5000, 1 << 20].map(n => new Uint8Array(n).fill(9).buffer);
        postMessage(buffers, buffers);\`);
      const { promise, resolve, reject } = Promise.withResolvers();
      const closed = Promise.withResolvers();
      worker.onmessage = event => resolve(event.data);
      worker.onerror = reject;
      worker.addEventListener("close", () => closed.resolve());
      const buffers = await promise;
      await closed.promise;
      Bun.gc(true);
      console.log(JSON.stringify(buffers.map(buffer => [dedicatedByteRange.containsBytesOf(buffer), new Uint8Array(buffer).at(-1)])));
    `;
    expect(await run(script)).toEqual(
      prints([
        [hasRange, 9],
        [hasRange, 9],
        [hasRange, 9],
      ]),
    );
  });

  test("an ordinary program allocates from it", async () => {
    expect(await run(report)).toEqual(prints({ inside: [hasRange, hasRange, hasRange, hasRange] }));
  });

  // (By default a memory has more than 4 GB of addresses, most of them inaccessible. They are of the same domain.)
  test.skipIf(locksEnvironment || typeof WebAssembly === "undefined")(
    "a WebAssembly.Memory whose bounds are checked allocates from it, also after it grew",
    async () => {
      const script = `
        const { dedicatedByteRange } = require("bun:internal-for-testing");
        const memory = new WebAssembly.Memory({ initial: 2, maximum: 64 });
        const inside = [dedicatedByteRange.containsBytesOf(memory.buffer)];
        memory.grow(20);
        new Uint8Array(memory.buffer)[21 * 65536] = 1;
        inside.push(dedicatedByteRange.containsBytesOf(memory.buffer));
        console.log(JSON.stringify(inside));
      `;
      expect(await run(script, { env: { ...bunEnv, BUN_JSC_useWasmFastMemory: "0" } })).toEqual(
        prints([hasRange, hasRange]),
      );
    },
  );

  // With either, an allocator without domains takes memory from the system and not from an arena. (A build that locks its environment reads the first only.)
  test.skipIf(!hasRange)("the options of the allocator that do without arenas do not turn it off", async () => {
    const env = { ...bunEnv, MIMALLOC_ARENA_RESERVE: "0", MIMALLOC_DISALLOW_ARENA_ALLOC: "1" };
    expect(await run(report, { env })).toEqual(prints({ inside: [true, true, true, true] }));
  });

  const underLimit = (megabytes: number, kind: "v" | "d" = "v") => [
    "sh",
    "-c",
    `ulimit -${kind} ${megabytes * 1024} && exec "$@"`,
    "--",
  ];

  // Once as it is, and once under a limit on address space.
  async function expectWithAndWithoutLimit(script: string, expected: ReturnType<typeof prints>) {
    const [withoutLimit, underLimitOf24GB] = await Promise.all([
      run(script),
      run(script, { before: underLimit(24 * 1024) }),
    ]);
    expect({ withoutLimit, underLimitOf24GB }).toEqual({ withoutLimit: expected, underLimitOf24GB: expected });
  }

  test.skipIf(!hasRange).each([2, 4, 24])("a limit on address space of %d GB does not turn it off", async limitInGB => {
    expect(await run(report, { before: underLimit(limitInGB * 1024) })).toEqual(
      prints({ inside: [true, true, true, true] }),
    );
  });

  test.skipIf(!hasRange).each([1, 4, 24])("a limit on data of %d GB does not turn it off", async limitInGB => {
    expect(await run(report, { before: underLimit(limitInGB * 1024, "d") })).toEqual(
      prints({ inside: [true, true, true, true] }),
    );
  });

  // A process for each: a range stays, and the next one is larger. Never written to, so it costs address space only.
  test.skipIf(!hasRange).each([1024, 1280, 1536, 2016])(
    "under a limit, the range that is added for a buffer of %d MB holds it",
    async megabytes => {
      const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      console.log(JSON.stringify({ inside: dedicatedByteRange.containsBytesOf(new ArrayBuffer(${megabytes} * 2 ** 20)) }));
    `;
      expect(await run(script, { before: underLimit(24 * 1024) })).toEqual(prints({ inside: true }));
    },
  );

  // The buffers are never written to, so they cost address space only.
  test.skipIf(!hasRangeInRelease).each([4, 24])(
    "buffers leave room for 32 MB of strings, 100,000 objects and a native block under a limit of %d GB",
    async limitInGB => {
      const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const held = [];
      const errors = new Set();
      let outside = 0;
      for (let size = 2 ** 28; size >= 64; size /= 2) {
        try {
          for (;;) {
            held.push(new ArrayBuffer(size));
            if (!dedicatedByteRange.containsBytesOf(held.at(-1))) outside++;
          }
        } catch (error) {
          errors.add(error.name + ": " + error.message);
        }
      }
      // (Not by way of a Buffer: there is no room for one.)
      const strings = Array.from({ length: 32 }, (_, i) => String.fromCharCode(97 + i).repeat(2 ** 20));
      const objects = Array.from({ length: 100_000 }, (_, i) => ({ i }));
      const result = JSON.stringify({
        outside,
        errors: [...errors],
        strings: strings.reduce((sum, string) => sum + string.length, 0),
        objects: objects.length,
        native: dedicatedByteRange.containsNativeBlockOfSize(2 ** 20),
      });
      // (What prints may need bytes of its own, and those come from the domain of the buffers.)
      held.length = 0;
      Bun.gc(true);
      console.log(result);
    `;
      expect(await run(script, { before: underLimit(limitInGB * 1024) })).toEqual(
        prints({
          outside: 0,
          errors: ["RangeError: Out of memory"],
          strings: 32 * 2 ** 20,
          objects: 100_000,
          native: false,
        }),
      );
    },
  );

  // The buffers are never written to, so they cost address space only.
  test.skipIf(!hasRangeInRelease)(
    "when there is no room for more bytes, the constructors, Buffer's allocators and slice throw",
    async () => {
      const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const held = [];
      const errors = new Set();
      let outside = 0;
      function make(fn) {
        try {
          const bytes = fn();
          held.push(bytes);
          if (dedicatedByteRange.containsBytesOf(bytes)) return true;
          outside++;
        } catch (error) {
          errors.add(error.name + ": " + error.message);
        }
        return false;
      }
      for (let size = 2 ** 28; size >= 64; size /= 2) while (make(() => new ArrayBuffer(size)));
      // A small one may still find room in a page that is in use.
      for (const size of [8, 48, 1000, 1001, 4096, 70_000, 1 << 20]) {
        make(() => new Uint8Array(size));
        make(() => new SharedArrayBuffer(size));
        make(() => Buffer.alloc(size));
        make(() => Buffer.allocUnsafeSlow(size));
        make(() => held[0].slice(0, size));
      }
      const result = JSON.stringify({ outside, errors: [...errors], native: dedicatedByteRange.containsNativeBlockOfSize(4096) });
      // (What prints may need bytes of its own, and those come from the domain of the buffers.)
      held.length = 0;
      Bun.gc(true);
      console.log(result);
    `;
      expect(await run(script, { before: underLimit(4 * 1024) })).toEqual(
        prints({ outside: 0, errors: ["RangeError: Out of memory"], native: false }),
      );
    },
  );

  test.skipIf(!hasRangeInRelease)("when there is no room for more bytes, posting a small message throws", async () => {
    const script = `
      const { port1, port2 } = new MessageChannel();
      port1.postMessage(0);
      const held = [];
      for (let size = 2 ** 28; size >= 64; size /= 2) try { for (;;) held.push(new ArrayBuffer(size)); } catch {}
      let caught;
      try { for (let i = 0; i < 20_000; i++) port1.postMessage(i); } catch (error) { caught = error.name + ": " + error.message; }
      held.length = 0;
      Bun.gc(true);
      port1.postMessage(0);
      port2.close();
      console.log(JSON.stringify({ caught }));
    `;
    expect(await run(script, { before: underLimit(4 * 1024) })).toEqual(
      prints({ caught: "RangeError: Out of memory" }),
    );
  });

  test.skipIf(!hasRangeInRelease)("buffers leave room for strings when no file descriptor is left", async () => {
    const script = `
      const { openSync } = require("fs");
      let code;
      try { for (;;) openSync("/dev/null", "r"); } catch (error) { code = error.code; }
      const held = [];
      for (let size = 2 ** 28; size >= 64; size /= 2) try { for (;;) held.push(new ArrayBuffer(size)); } catch {}
      const strings = Array.from({ length: 32 }, (_, i) => String.fromCharCode(97 + i).repeat(2 ** 20));
      held.length = 0;
      Bun.gc(true);
      console.log(JSON.stringify({ code, strings: strings.length }));
    `;
    const before = [...underLimit(4 * 1024), "sh", "-c", 'ulimit -n 256 && exec "$@"', "--"];
    expect(await run(script, { before })).toEqual(prints({ code: "EMFILE", strings: 32 }));
  });

  // Each reserves 4 GB of addresses, which the collector does not count: it has to be told when they run out.
  test.skipIf(!hasRangeInRelease)(
    "buffers that can grow and are dropped at once do not run out of addresses",
    async () => {
      const script = `
      const growable = new ArrayBuffer(0, { maxByteLength: 2 ** 32 });
      const errors = new Set();
      for (let i = 0; i < 600; i++) {
        try {
          structuredClone(growable);
        } catch (error) {
          errors.add(error.name + ": " + error.message);
        }
      }
      console.log(JSON.stringify([...errors]));
    `;
      expect(await run(script)).toEqual(prints([]));
    },
  );

  // Nothing of Bun or of WebKit maps between 48 TB and 74 TB (on arm64: 38 TB and 64 TB) but the allocator: a convention that the kernel does not enforce. An arena is anonymous, a multiple of 256 KB, and counted by the allocator. What draws its address (stacks, the JIT, structures) is not.
  test.skipIf(!hasRange)(
    "after buffers, text, fetch, zlib, crypto, a clone, a Worker and a hot loop, only arenas are mapped in the windows of the domains, and no block has moved",
    async () => {
      const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const { describe, heapStats } = require("bun:jsc");
      const crypto = require("crypto");
      const zlib = require("zlib");
      const text = Buffer.alloc(280_000, "h\u00e9llo w\u00f6rld ").toString();
      using server = Bun.serve({ port: 0, fetch: async request => new Response(await request.arrayBuffer()) });
      const worker = new Worker("data:text/javascript,onmessage = event => postMessage(event.data.map(n => n * 2))");
      const { promise: answered, resolve, reject } = Promise.withResolvers();
      worker.onmessage = resolve;
      worker.onerror = reject;
      worker.postMessage(Array.from({ length: 10000 }, (_, i) => i));
      const held = [
        Buffer.from(text).toString("base64"),
        Buffer.concat([Buffer.alloc(70000), Buffer.from(text, "utf16le")]),
        new TextDecoder().decode(new TextEncoder().encode(text)),
        await (await fetch(server.url, { method: "POST", body: text })).arrayBuffer(),
        await (await fetch(server.url, { method: "POST", body: text })).text(),
        zlib.gunzipSync(zlib.gzipSync(text)),
        zlib.brotliDecompressSync(zlib.brotliCompressSync(text)),
        Bun.inflateSync(Bun.deflateSync(text)),
        crypto.createHash("sha256").update(text).digest(),
        crypto.createHmac("sha256", "key").update(text).digest("hex"),
        crypto.randomBytes(5000),
        await crypto.subtle.digest("SHA-256", Buffer.from(text)),
        new crypto.X509Certificate(${JSON.stringify(tls.cert)}).raw,
        structuredClone({ text, bytes: new Uint8Array(70000), map: new Map([[1, { a: [text] }]]) }),
        JSON.parse(JSON.stringify(Array.from({ length: 20000 }, (_, i) => ({ i, name: "n" + i })))),
        require("fs").readFileSync(process.execPath).subarray(0, 1),
        await Bun.file(process.execPath).slice(0, 100000).arrayBuffer(),
        Bun.spawnSync([process.execPath, "--version"]).stdout,
        text.normalize("NFD"),
        new Intl.ListFormat("en").format(text.split(" ").slice(0, 1000)),
        (await answered).data,
      ];
      worker.terminate();
      for (let i = 0; i < 3_000_000; i++) held[0] = Math.imul(i, held.length) ^ held[0];

      // Other threads map and unmap, so the count has to be the same on both sides of the read.
      let counted, maps;
      do {
        counted = heapStats().mimalloc.reserved;
        maps = require("fs").readFileSync("/proc/self/maps", "utf8");
      } while (!Bun.deepEquals(counted, heapStats().mimalloc.reserved));
      const mappings = maps.trim().split("\\n")
        .map(line => {
          const [range, access, , , , name = ""] = line.split(/ +/);
          const [start, end] = range.split("-").map(address => parseInt(address, 16));
          return { start, end, kind: access + name.replace("[anon:mimalloc]", "") }; // (Some kernels show the name that the allocator gives to what it maps.)
        })
        .filter(({ start, end }) => end > ${firstWindow} && start < ${endOfWindows});
      const ranges = [];
      for (const { start, end } of mappings)
        if (ranges.at(-1)?.end === start) ranges.at(-1).end = end;
        else ranges.push({ start, end });
      const mapped = ranges.reduce((sum, { start, end }) => sum + end - start, 0);
      console.log(JSON.stringify({
        namedOrExecutableOrShared: [...new Set(mappings.map(({ kind }) => kind))].filter(kind => kind !== "rw-p" && kind !== "---p"),
        notMultiplesOf256KB: ranges.filter(({ start, end }) => (end - start) % 2 ** 18).length,
        someButLessThan64GB: mapped > 0 && mapped < 2 ** 36,
        moreThanIsCounted: mapped > counted.current,
        structureLiesThere: (address => address >= ${firstWindow} && address < ${endOfWindows})(parseInt(/Structure (0x[0-9a-f]+)/.exec(describe({}))[1], 16)),
        moved: dedicatedByteRange.domainsOfAllocators().adoptedBlocksMoved,
      }));
    `;
      await expectWithAndWithoutLimit(
        script,
        prints({
          namedOrExecutableOrShared: [],
          notMultiplesOf256KB: 0,
          someButLessThan64GB: true,
          moreThanIsCounted: false,
          structureLiesThere: false,
          moved: 0,
        }),
      );
    },
  );

  // Never written to, so it costs address space only.
  test.skipIf(!hasRange)("the largest buffers are in it too", async () => {
    const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const inArena = new ArrayBuffer(1536 * 1024 * 1024);
      const tooLarge = new ArrayBuffer(4 * 1024 * 1024 * 1024);
      console.log(JSON.stringify({
        inArena: dedicatedByteRange.containsBytesOf(inArena),
        tooLarge: dedicatedByteRange.containsBytesOf(tooLarge),
        byteLength: tooLarge.byteLength,
      }));
    `;
    expect(await run(script)).toEqual(prints({ inArena: true, tooLarge: true, byteLength: 4 * 1024 * 1024 * 1024 }));
  });

  // Bun hands JavaScript memory that its own code allocated. In Rust what holds no pointer (Vec<u8>, String) is of domain 1, as buffers are, and what may hold one of domain 8.
  test.skipIf(!hasRange)("bytes that Bun's own code allocates are not where objects are", async () => {
    const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const fs = require("fs");
      const text = Buffer.alloc(280_000, "h\u00e9llo w\u00f6rld ").toString();
      using server = Bun.serve({
        port: 0,
        async fetch(request) {
          if (request.method === "POST") return Response.json(dedicatedByteRange.domainOf(await request.arrayBuffer()));
          return new Response(text);
        },
      });
      const made = {
        fromString: Buffer.from(text),
        fromBase64: Buffer.from(btoa(Buffer.alloc(5000, "x").toString()), "base64"),
        readFileSync: fs.readFileSync(process.execPath).subarray(0, 1),
        file: await Bun.file(process.execPath).slice(0, 100000).arrayBuffer(),
        response: await new Response(text).arrayBuffer(),
        fetched: await (await fetch(server.url)).arrayBuffer(),
        chunk: (await (await fetch(server.url)).body.getReader().read()).value,
        // (Output that is small is copied to a small typed array. This does not compress.)
        gzip: Bun.gzipSync(crypto.getRandomValues(new Uint8Array(60_000))),
        gunzip: Bun.gunzipSync(Bun.gzipSync(text)),
        spawned: Bun.spawnSync([process.execPath, "--version"]).stdout,
      };
      const domains = Object.fromEntries(Object.entries(made).map(([name, bytes]) => [name, dedicatedByteRange.domainOf(bytes)]));
      domains.requestBody = await (await fetch(server.url, { method: "POST", body: text })).json();
      console.log(JSON.stringify(domains));
    `;
    await expectWithAndWithoutLimit(
      script,
      prints({
        fromString: 1,
        fromBase64: 1,
        readFileSync: 1,
        file: 1,
        response: 1,
        fetched: 1,
        chunk: 1,
        gzip: 1,
        gunzip: 1,
        spawned: 1,
        requestBody: 1,
      }),
    );
  });

  test.skipIf(!hasRange)("what Rust allocates is sorted by its alignment, and arenas are apart", async () => {
    const script = `console.log(JSON.stringify(require("bun:internal-for-testing").dedicatedByteRange.rustDomains()));`;
    await expectWithAndWithoutLimit(
      script,
      prints({
        vecU8: 1,
        shrunkVecU8: 1,
        blobType: 1,
        shortMessage: 1,
        vecU16: 1,
        vecU32: 8,
        boxUsize: 8,
        apartBox: 0,
        apartZeroed: 0,
        arena: 10,
      }),
    );
  });

  // Where an allocator without domains stops using arenas. Never written to.
  test.skipIf(!hasRange)("buffers of about 2 GB are in it too", async () => {
    const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const made = [2 ** 31 - 2 ** 22 + 1, 2 ** 31 - 1, 2 ** 31].map(size => new ArrayBuffer(size));
      console.log(JSON.stringify({
        inside: made.map(buffer => dedicatedByteRange.containsBytesOf(buffer)),
      }));
    `;
    await expectWithAndWithoutLimit(script, prints({ inside: [true, true, true] }));
  });

  test.skipIf(!hasRange)("who asks decides where memory comes from", async () => {
    const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const { adoptedBlocksMoved, borrowedBlocksAmongOtherData, ...domains } = dedicatedByteRange.domainsOfAllocators();
      console.log(JSON.stringify(domains));
    `;
    await expectWithAndWithoutLimit(
      script,
      prints({
        malloc: 0,
        operatorNew: 0,
        fastMalloc: 11,
        fastRealloc: 11,
        fastReallocOfNull: 11,
        storageAfterFastRealloc: 2,
        storageOfVectorOfBytes: 4,
        storageOfVectorOfCharacters: 4,
        heapAllocatedVector: 9,
        storageOfVectorOfPointers: 2,
        storageOfDeque: 2,
        tableOfHashMap: 2,
        spilledArguments: 6,
        tableOfSparseMap: 6,
        vectorOfValues: 6,
        vectorOfBarriers: 6,
        fixedVectorOfBarriers: 6,
        globalVariables: 6,
        spilledMarkedList: 6,
        queueOfStream: 6,
        queueOfMicrotasks: 6,
        rangesForReviverHoldNumber: false,
        storageOfVectorOfFloat16: 4,
        fixedVectorOfChosenWords: 4,
        fixedVectorOfNumbers: 2,
        fixedVectorOfPointers: 9,
        fastAllocatedClass: 9,
        tzoneAllocatedClass: 9,
        vm: 9,
        utf8OfArgument: 1,
        stringOfPeer: 1,
        receiveBufferOfLoop: 1,
        udpSendHeadersOfLoop: 0,
        chunksOfStream: 1,
        copyOfSharedBytes: 1,
      }),
    );
  });

  test.skipIf(!hasRange)("strings, the storage of arrays and cells each have a domain", async () => {
    const script = `
      const { domainOf } = require("bun:internal-for-testing").dedicatedByteRange;
      const numbers = JSON.parse("[" + Array(5000).fill("2.402625891612e-311").join(",") + "]");
      const few = [];
      for (let i = 0; i < 3; i++) few.push(i + 0.5);
      const domains = {};
      for (const length of [1, 20, 300, 5000, 100000, 2 ** 20]) {
        const parsed = JSON.parse('"' + "a".repeat(length) + '"');
        const wide = "\\u3042".repeat(length) + length;
        for (const [name, string] of Object.entries({ parsed, wide, decoded: new TextDecoder().decode(new Uint8Array(length).fill(97)) }))
          (domains[name] ??= new Set()).add(domainOf(string, "string"));
      }
      console.log(JSON.stringify({
        ...Object.fromEntries(Object.entries(domains).map(([name, set]) => [name, [...set]])),
        butterflies: [domainOf(few, "butterfly"), domainOf(numbers, "butterfly")],
        cells: [domainOf(few, "cell"), domainOf({}, "cell"), domainOf(() => {}, "cell")],
        bytesInACellAndInABlock: [domainOf(new Uint8Array(8)), domainOf(new Uint8Array(1001))],
      }));
    `;
    // A string of one Latin-1 character is a static string of the engine, in no domain. The first length gives it.
    await expectWithAndWithoutLimit(
      script,
      prints({
        parsed: [-1, 5],
        wide: [5],
        decoded: [-1, 5],
        butterflies: [6, 6],
        cells: [7, 7, 7],
        bytesInACellAndInABlock: [3, 1],
      }),
    );
  });

  test.skipIf(!hasRange)("the characters of a string that do not follow its header lie among bytes", async () => {
    const script = `
      const { domainOf } = require("bun:internal-for-testing").dedicatedByteRange;
      const text = Buffer.alloc(100_000, "z").toString();
      const made = [
        JSON.stringify({ text }),
        JSON.stringify({ text: text + "\\u3042" }),
        new TextDecoder("utf-16le").decode(new Uint8Array(100_000).fill(66)),
        new TextDecoder().decode(new Uint8Array(2 << 20).fill(66)),
      ];
      console.log(JSON.stringify(made.map(string => [domainOf(string, "string"), domainOf(string, "characters")])));
    `;
    // JavaScriptCore allocated the first two buffers, Rust the third, Bun's C++ the fourth.
    await expectWithAndWithoutLimit(
      script,
      prints([
        [5, 1],
        [5, 1],
        [5, 1],
        [5, 1],
      ]),
    );
  });

  // It holds the pointer to the bytes and their length.
  test.skipIf(!hasRange)("the object that stands for a buffer in native code lies among objects", async () => {
    const script = `
      const { domainOf } = require("bun:internal-for-testing").dedicatedByteRange;
      const buffer = new ArrayBuffer(64);
      const made = {
        "new ArrayBuffer": buffer,
        "ArrayBuffer#slice": buffer.slice(8),
        "structuredClone": structuredClone(buffer),
        "new SharedArrayBuffer": new SharedArrayBuffer(64),
        "Uint8Array#buffer": new Uint8Array(8).buffer,
        "Buffer#buffer": Buffer.alloc(5000).buffer,
      };
      console.log(JSON.stringify(Object.entries(made).map(([name, value]) => [name, domainOf(value, "arrayBufferObject")])));
    `;
    await expectWithAndWithoutLimit(
      script,
      prints([
        ["new ArrayBuffer", 9],
        ["ArrayBuffer#slice", 9],
        ["structuredClone", 9],
        ["new SharedArrayBuffer", 9],
        ["Uint8Array#buffer", 9],
        ["Buffer#buffer", 9],
      ]),
    );
  });

  // Nobody handed the memory over, so it cannot move: whoever looks at it through bun:ffi wants to see that memory.
  test.skipIf(!hasRange)("a view of native memory that has no deallocator is a view of that memory", async () => {
    const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const { toArrayBuffer, toBuffer, ptr } = require("bun:ffi");
      const numbers = [];
      for (let i = 0; i < 40; i++) numbers.push(i + 0.5);
      const storage = parseInt(/butterfly (0x[0-9a-f]+)/.exec(require("bun:jsc").describe(numbers))[1], 16);
      const counts = () => {
        const { borrowedBlocksAmongOtherData, adoptedBlocksMoved } = dedicatedByteRange.domainsOfAllocators();
        return [borrowedBlocksAmongOtherData, adoptedBlocksMoved];
      };
      const before = counts();
      const fromArrayBuffer = new Float64Array(toArrayBuffer(storage, 0, 64));
      const between = counts();
      const fromBuffer = new Float64Array(toBuffer(storage, 0, 64).buffer, 0, 8);
      const after = counts();
      numbers[0] = 1234.5;
      fromArrayBuffer[1] = 77.25;
      fromBuffer[2] = 88.75;
      console.log(JSON.stringify({
        domains: [dedicatedByteRange.domainOf(numbers, "butterfly"), dedicatedByteRange.domainOf(fromArrayBuffer), dedicatedByteRange.domainOf(fromBuffer)],
        sameAddress: [ptr(fromArrayBuffer) === storage, ptr(fromBuffer) === storage],
        seenThroughViews: [fromArrayBuffer[0], fromBuffer[0]],
        seenInMemory: numbers.slice(1, 3),
        borrowedAndMoved: [between, after].map((now, i) => now.map((count, j) => count - [before, between][i][j])),
      }));
    `;
    await expectWithAndWithoutLimit(
      script,
      prints({
        domains: [6, 6, 6],
        sameAddress: [true, true],
        seenThroughViews: [1234.5, 1234.5],
        seenInMemory: [77.25, 88.75],
        borrowedAndMoved: [
          [1, 0],
          [1, 0],
        ],
      }),
    );
  });

  // With a deallocator too: the library may go on using the memory until that is called.
  test.skipIf(isASAN || !(isLinux || isMacOS))(
    "a view of native memory that has a deallocator is a view of that memory",
    async () => {
      using dir = tempDir("native-memory-with-deallocator", {
        "library.c": `
        void* malloc(unsigned long);
        void free(void*);
        int freed;
        void* make(void) { unsigned char* bytes = malloc(1000); bytes[0] = 1; bytes[1] = 0; return bytes; }
        void release(void* bytes, void* context) { freed++; free(bytes); }
        void* address_of_release(void) { return release; }
        void write_first(unsigned char* bytes, int value) { bytes[0] = value; }
        int read_second(unsigned char* bytes) { return bytes[1]; }
        int count_freed(void) { return freed; }
      `,
      });
      const script = `
      const { cc, ptr, toArrayBuffer, toBuffer } = require("bun:ffi");
      const { symbols } = cc({
        source: ${JSON.stringify(join(String(dir), "library.c"))},
        symbols: {
          make: { returns: "ptr" },
          address_of_release: { returns: "ptr" },
          write_first: { args: ["ptr", "int"] },
          read_second: { args: ["ptr"], returns: "int" },
          count_freed: { returns: "int" },
        },
      });
      const keep = [];
      console.log(JSON.stringify([toArrayBuffer, toBuffer].map(view => {
        const native = symbols.make();
        const made = view(native, 0, 1000, null, symbols.address_of_release());
        const bytes = new Uint8Array(made.buffer ?? made, made.byteOffset ?? 0, 1000);
        keep.push(made);
        const sameAddress = ptr(bytes) === native;
        const freed = symbols.count_freed();
        if (!sameAddress || freed) return { sameAddress, freed };
        symbols.write_first(native, 9);
        bytes[1] = 7;
        return { sameAddress, freed, seenByScript: bytes[0], seenByLibrary: symbols.read_second(native) };
      })));
    `;
      const seen = { sameAddress: true, freed: 0, seenByScript: 9, seenByLibrary: 7 };
      expect(await run(script)).toEqual(prints([seen, seen]));
    },
  );

  // Native code allocates a block in whatever way, and hands it to an ArrayBuffer to free. That is checked in one place.
  test.skipIf(!hasRange)("a block that native code hands over lies among bytes", async () => {
    const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const { Database } = require("bun:sqlite");
      const database = new Database(":memory:");
      database.run("create table t (a)");
      const made = {
        database: database.serialize(),
        serialized: require("bun:jsc").serialize({ a: Buffer.alloc(1000, "b").toString() }),
        v8: require("v8").serialize({ a: Buffer.alloc(1000, "b").toString() }),
        snapshot: Bun.generateHeapSnapshot("v8", "arraybuffer"),
        blob: await new Blob([new Uint8Array(9 << 20)]).arrayBuffer(),
      };
      console.log(JSON.stringify({
        domains: Object.fromEntries(Object.entries(made).map(([name, bytes]) => [name, dedicatedByteRange.domainOf(bytes)])),
        moved: dedicatedByteRange.domainsOfAllocators().adoptedBlocksMoved > 0,
      }));
    `;
    await expectWithAndWithoutLimit(
      script,
      prints({ domains: { database: 1, serialized: 1, v8: 1, snapshot: 1, blob: 1 }, moved: true }),
    );
  });

  test.skipIf(!hasRange)("the bytes of a certificate are allocated among bytes and do not move", async () => {
    const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const certificate = new (require("crypto").X509Certificate)(${JSON.stringify(tls.cert)});
      const before = dedicatedByteRange.domainsOfAllocators().adoptedBlocksMoved;
      const raw = certificate.raw;
      console.log(JSON.stringify({
        byteLength: raw.byteLength,
        inside: dedicatedByteRange.containsBytesOf(raw),
        moved: dedicatedByteRange.domainsOfAllocators().adoptedBlocksMoved - before,
      }));
    `;
    await expectWithAndWithoutLimit(script, prints({ byteLength: 998, inside: true, moved: 0 }));
  });

  // A block that is not from a domain of bytes is moved, and its deallocator, which clears the key, is lost.
  test.skipIf(!hasRange)("the copy of a key that is passed in a buffer does not move", async () => {
    const script = `
      const { dedicatedByteRange } = require("bun:internal-for-testing");
      const { createSecureContext } = require("tls");
      const [key, cert] = ${JSON.stringify([tls.key, tls.cert])}.map(text => Buffer.from(text));
      const before = dedicatedByteRange.domainsOfAllocators().adoptedBlocksMoved;
      createSecureContext({ key: new Uint8Array(key), cert });
      console.log(JSON.stringify({ moved: dedicatedByteRange.domainsOfAllocators().adoptedBlocksMoved - before }));
    `;
    await expectWithAndWithoutLimit(script, prints({ moved: 0 }));
  });

  // A string is a header with a length and a pointer, and characters behind it. Where characters were, no header comes.
  test.skipIf(!hasRange)("no string of 1 to 60 MB starts where a string of 100 MB was", async () => {
    const script = `
      const { addressOf, domainOf } = require("bun:internal-for-testing").dedicatedByteRange;
      const start = (() => addressOf("a".repeat(100 * 2 ** 20), "string"))();
      Bun.gc(true);
      const later = [1, 2, 3, 5, 8, 13, 21, 34, 60].map(size => "a".repeat(size * 2 ** 20));
      console.log(JSON.stringify({
        domain: domainOf(start, "address"),
        offsets: later.map(string => addressOf(string, "string") - start).filter(offset => offset >= 0 && offset < 100 * 2 ** 20),
      }));
    `;
    await expectWithAndWithoutLimit(script, prints({ domain: 5, offsets: [] }));
  });

  test.skipIf(!hasRange)("no string of another size comes to a page that held strings of 100 characters", async () => {
    const script = `
      const { addressOf } = require("bun:internal-for-testing").dedicatedByteRange;
      // (Parsed: each has a block of its own.)
      const make = length => JSON.parse(JSON.stringify(Array.from({ length: 5000 }, (_, i) => String(i).padStart(length, "x"))));
      const pageOf = string => Math.floor(addressOf(string, "string") / 65536);
      const pages = (() => new Set(make(100).map(pageOf)))();
      Bun.gc(true);
      const later = [40, 300, 900].flatMap(make);
      console.log(JSON.stringify({ pages: pages.size > 5, taken: later.filter(string => pages.has(pageOf(string))).length }));
    `;
    await expectWithAndWithoutLimit(script, prints({ pages: true, taken: 0 }));
  });
});
