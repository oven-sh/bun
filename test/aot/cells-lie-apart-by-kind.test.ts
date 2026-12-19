// In a build with --hardened-malloc=on the cells that hold words of input (arrays with their storage, BigInts, the frames of suspended functions, the tables of Map and
// Set) have a space for each kind, and an address that has held cells of one kind holds none of another kind later.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { join } from "node:path";
import { locksEnvironment } from "./hardened";
import { hasHardenedMalloc } from "./hardened-malloc";
import { run } from "./harness/run";
import { test } from "./supported";

const env = { ...bunEnv, BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1" };

async function printedBy(program: string) {
  using dir = tempDir("aot-cells-by-kind", { "app.ts": program });
  const cwd = String(dir);
  const built = await run([bunExe(), "build", "--compile", "--aot", "app.ts", "--outfile", "app"], cwd, env);
  expect(built.stderr).not.toMatch(/^error\b/m);
  expect(built.exitCode).toBe(0);
  const { stdout, stderr, exitCode } = await run([join(cwd, "app")], cwd, env);
  return { printed: stdout && JSON.parse(stdout), stderr, exitCode };
}

// A locked environment opens bun:internal-for-testing to no compiled code. In a debug build compiled BigInt arithmetic fails an assertion in JSCell::finishCreation, with and without --hardened-malloc.
const testHere = test.skipIf(!hasHardenedMalloc || isASAN || isDebug || locksEnvironment);

testHere("every live cell of a kind lies in the space of its kind, however it was made", async () => {
  const { printed, ...rest } = await printedBy(`
    import { dedicatedByteRange } from "bun:internal-for-testing";
    const kept: unknown[] = [];
    const n = Number(process.argv.length) + 3;

    // Arrays: literals, holes, rest, slice and the other copies, JSON, regular expressions, arguments, and lists made by the library.
    for (let i = 0; i < 2000; ++i) {
      const numbers = [i + 0.5, i + 1.5, i + 2.5];
      const objects = [{ i }, { i }];
      kept.push(numbers, objects, [], new Array(n), Array(n).fill(i), Array.of(i, i + 1), Array.from({ length: n }, (_, k) => k * i));
      kept.push(numbers.slice(1), objects.slice(), [...numbers, ...objects], numbers.concat([1, 2]), numbers.map(x => x * 2), numbers.filter(x => x > 1));
      kept.push(JSON.parse('[1.5,2.5,{"a":[1,2,3]},"x"]'), "a,b,c".split(","), /(\\d)(\\d)/.exec("12"), Object.keys({ a: 1, b: 2 }), Object.entries({ a: 1 }));
      kept.push((function (..._: number[]) { return arguments; })(i, n), ((...rest: number[]) => rest)(i, n, 3.5), [numbers, objects].flat(), numbers.toSorted(), [...new Set(numbers)]);
      const [, ...others] = numbers;
      kept.push(others, Object.assign([1, 2], { named: i }), structuredClone(numbers));
    }
    class Heir extends Array<unknown> {}
    class HeirWithField extends Array<unknown> { named = 1; }
    for (let i = 0; i < 2000; ++i) kept.push(new Heir(3), new HeirWithField(2), new Heir(i, i + 0.5, {}), Heir.from([1, 2, 3]), Reflect.construct(Array, [4], Heir));
    // BigInts: literals, arithmetic, parsing, typed arrays and DataView.
    const words = new BigInt64Array([1n << 62n, 5n]);
    for (let i = 0; i < 2000; ++i) {
      const big = BigInt(i) * 12345678901234567890n + 1n;
      kept.push(big, big * big, big - 1n, -big, big / 3n, big % 7n, big << 70n, big >> 3n, big & 0xffn, big | 1n << 80n, big ^ 5n, ~big, big ** 3n);
      kept.push(BigInt("987654321987654321" + i), BigInt.asUintN(64, big), BigInt.asIntN(100, big), words[0], words.at(1), new DataView(words.buffer).getBigUint64(0), BigInt(i + 2 ** 60));
    }
    // Maps and Sets of every width, which grow and shrink.
    for (let i = 0; i < 500; ++i) {
      const map = new Map<unknown, unknown>(), set = new Set<unknown>();
      for (let k = 0; k < n + i % 50; ++k) { map.set(k, k + 0.5); map.set("k" + k, {}); set.add(k).add("s" + k); }
      for (let k = 0; k < n; ++k) map.delete(k);
      kept.push(map, set, new Map(map), new Set(set), Map.groupBy([1, 2, 3], x => x % 2), new Map([[{}, i]]));
    }
    // Suspended functions.
    async function waits(i: number) { const list = [i, i + 0.5]; await new Promise(() => {}); return list; }
    function* yields(i: number) { const list = [i]; yield list; yield i; }
    async function* both(i: number) { for (const x of yields(i)) { await null; yield x; } }
    for (let i = 0; i < 1000; ++i) {
      const generator = yields(i);
      generator.next();
      const asynchronous = both(i);
      kept.push(waits(i), generator, asynchronous, asynchronous.next());
    }
    await null;
    const before = dedicatedByteRange.cellsAmongOtherKinds();
    Bun.gc(true);
    console.log(JSON.stringify([before, dedicatedByteRange.cellsAmongOtherKinds(), kept.length > 0]));
  `);
  expect(rest).toEqual({ stderr: "", exitCode: 0 });
  for (const counts of printed.slice(0, 2)) {
    for (const [kind, { count, elsewhere, othersHere }] of Object.entries<any>(counts)) {
      expect({ kind, isThere: count > 500, elsewhere, othersHere }).toEqual({
        kind,
        isThere: true,
        elsewhere: 0,
        othersHere: 0,
      });
    }
  }
});

testHere("an address that held cells of one kind holds cells of no other kind", async () => {
  const { printed, ...rest } = await printedBy(`
    import { dedicatedByteRange } from "bun:internal-for-testing";
    const addressOf = (cell: unknown) => dedicatedByteRange.addressOf(cell, "cell");
    const makers: Record<string, (i: number) => unknown> = {
      arrays: i => [i + 0.5, i + 1.5, i + 2.5],
      longerArrays: i => [i, i + 1.5, 2, 3, 4, 5, 6, 7, 8, 9, 10.5],
      bigInts: i => BigInt(i) * 12345678901234567890n + 1n,
      objects: i => ({ a: i, b: i }),
      dates: i => new Date(i),
      strings: i => "text " + i + "!",
      numbers: i => new Number(i + 0.5),
      functions: i => () => i,
      typedArrays: () => new Uint8Array(1),
      maps: () => new Map(),
      hashers: i => new Bun.SHA512().update("input " + i),
      headers: () => new Headers(),
      largeBigInts: i => 1n << BigInt(200_000 + i % 64),
    };
    const size = 16384;
    // In blocks of 16 KB for the small cells, and to the byte for the large ones.
    const placeOf = (name: string, cell: unknown) => (name.startsWith("large") ? addressOf(cell) : Math.floor(addressOf(cell) / size));
    const places: Record<string, Set<number>> = {};
    const shared: string[] = [];
    let reused = 0, made = 0;
    for (let round = 0; round < 3; ++round) {
      for (const name in makers) {
        let cells: unknown[] | null = [];
        const here = new Set<number>();
        const count = name.startsWith("large") ? 200 : 40_000;
        for (let i = 0; i < count; ++i) cells.push(makers[name](i));
        // (The first few cells of some kinds lie in no block of their kind, and stay with it one by one.)
        const perPlace = new Map<number, number>();
        for (const cell of cells) { const place = placeOf(name, cell); perPlace.set(place, (perPlace.get(place) ?? 0) + 1); }
        for (const [place, count] of perPlace) if (name.startsWith("large") || count > 16) here.add(place);
        for (const other in places) {
          if (other === name || name.startsWith("large") !== other.startsWith("large")) continue;
          for (const place of here) if (places[other].has(place)) { shared.push(name + " where " + other + " were"); break; }
        }
        places[name] ??= new Set();
        for (const place of here) { if (round) { ++made; if (places[name].has(place)) ++reused; } places[name].add(place); }
        cells = null;
        Bun.gc(true);
        Bun.gc(true);
      }
    }
    console.log(JSON.stringify({ shared, isReusedByItsKind: reused > made / 2 }));
  `);
  expect({ printed, ...rest }).toEqual({
    printed: { shared: [], isReusedByItsKind: true },
    stderr: "",
    exitCode: 0,
  });
});

testHere("a kind keeps its addresses but not its pages", async () => {
  const { printed, ...rest } = await printedBy(`
    import { fullGC } from "bun:jsc";
    import { readFileSync } from "node:fs";
    const resident = () => Number(/RssAnon:\\s*(\\d+)/.exec(readFileSync("/proc/self/status", "latin1"))![1]) / 1024;
    // Never touched. It counts for the size of the heap, so that the engine starts no collection of its own.
    (globalThis as any).ballast = new ArrayBuffer(512 * 2 ** 20);
    Bun.gc(true);
    const atStart = resident();
    const growth = () => resident() - atStart;

    const held: bigint[] = [];
    function useOnce(cellSize: number, megabytes: number) {
      const before = process.resourceUsage().minorPageFault;
      while (held.length * cellSize < megabytes * 2 ** 20) held.push(BigInt(held.length + 1) << BigInt(cellSize * 8));
      const cost = { faults: process.resourceUsage().minorPageFault - before, growth: growth() };
      held.length = 0;
      // Unlike Bun.gc(true) this leaves the blocks unswept, as a collection that the engine starts does.
      fullGC();
      return cost;
    }

    for (let size = 200; size < 200_000; size = Math.ceil(size * 1.4)) useOnce(size, 16);
    const afterManySizes = growth();
    let whenIdle = afterManySizes;
    for (const deadline = performance.now() + 3000; whenIdle >= 16 && performance.now() < deadline; whenIdle = growth()) await Bun.sleep(20);

    const first = useOnce(300_000, 96);
    const shareFaultedAgain = useOnce(300_000, 96).faults / first.faults;
    const withAnotherSize = useOnce(400_000, 96).growth;
    fullGC();
    const afterCycleWithoutUse = growth();
    Bun.gc(true);
    const afterSweep = growth();
    console.log(JSON.stringify({ afterManySizes, whenIdle, shareFaultedAgain, withAnotherSize, afterCycleWithoutUse, afterSweep }));
  `);
  expect(rest).toEqual({ stderr: "", exitCode: 0 });
  // In MB, but for the share. A busy thread keeps 32 MB that it has no use for.
  const limits = {
    afterManySizes: 120,
    whenIdle: 16,
    shareFaultedAgain: 0.25,
    withAnotherSize: 165,
    afterCycleWithoutUse: 64,
    afterSweep: 20,
  };
  expect(
    Object.entries(limits).flatMap(([name, limit]) => (printed[name] < limit ? [] : `${name}: ${printed[name]}`)),
  ).toEqual([]);
});
