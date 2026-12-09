import { afterAll, beforeAll, expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./harness/run";
import { describe, test } from "./supported";

const files = {
  "wrong.layouts": "aot-order v1\nR 1\n",
  "other.layouts": "aot-order v1\nK 4 1 1 tid\nL 99999999 1 64\nK 255 x -1 t\nL\n",
  "main.mjs": `
    import { heapSize } from "bun:jsc";

    const hide = value => Reflect.get([value], process.argv.length * 0 + "");
    function Node(id, parent, flag) {
      this.id = id;
      this.start = id;
      this.end = id;
      this.parent = parent;
      this.first = parent;
      this.last = parent;
      this.flag = flag;
      this.rare = undefined;
    }
    function makeNode(id, parent, flag) {
      const node = new Node(hide(id), hide(parent), hide(flag));
      for (const name of hide(["symbol", "type", "scope"])) hide(node)[name] = parent;
      return node;
    }
    const makeEmpty = () => [];
    const root = { symbol: "a", type: "b", scope: "c" };

    function bytesEach(make) {
      const kept = (globalThis.kept = Array(20_000).fill(root));
      Bun.gc(true);
      const before = heapSize();
      for (let index = 0; index < kept.length; index++) kept[index] = make(index);
      Bun.gc(true);
      Bun.gc(true);
      return (heapSize() - before) / kept.length;
    }

    class Parcel {
      mark;
      #weight = 1;
      constructor(mark) { this.mark = mark; }
      weigh() { return this.#weight + this.mark; }
    }

    const changes = [
      list => list.push(1), list => list.push(1.5), list => list.push("a", {}, 3), list => list.unshift(0.5, 1),
      list => (list[0] = "a"), list => (list[2] = 1.5), list => (list[1e6] = 1), list => (list.length = 0),
      list => (list.length = 2), list => list.splice(0, 0, 1, 2), list => list.pop(), list => list.shift(),
      list => list.push(...new Set([1, 2])), list => list.fill(1.5).sort().reverse(), list => Object.freeze(list),
      list => ((list.name = 1), list.push(1.5), list.push(2)), list => Object.defineProperty(list, 0, { value: 1 }),
    ];

    const cases = {
      nodes() {
        globalThis.holder = makeNode(0, root, true);
        globalThis.holder[process.env.SECRET] = process.env.SECRET;
        return bytesEach(id => makeNode(id, root, id % 2 === 0));
      },
      misfits() {
        const values = [1, -0, 0.5, NaN, -(2 ** 31), 2 ** 31, true, null, undefined, "text", 1n, Symbol.iterator, root];
        const nodes = values.flatMap(value => {
          const changed = makeNode(1, root, true);
          changed.id = changed.parent = changed.flag = changed.rare = changed.type = value;
          delete changed.start;
          changed.start = value;
          return [makeNode(value, value, value), changed, Object.freeze({ ...changed })];
        });
        Bun.gc(true);
        return [nodes.map(node => Bun.inspect(Object.entries(node))), new Parcel(2).weigh()];
      },
      empty: () => bytesEach(makeEmpty),
      parsedEmpty: () => bytesEach(() => JSON.parse(hide("[[]]"))[0]),
      parsedPair: () => bytesEach(index => JSON.parse(hide('{"p":' + index + ',"q":2}'))),
      changedLists: () =>
        [makeEmpty, () => JSON.parse(hide("[[]]"))[0]].map(make => {
          const lists = Array.from({ length: 5000 }, make).slice(-changes.length - 1);
          changes.forEach((change, index) => change(lists[index]));
          Bun.gc(true);
          return lists.map(list => [list.length, Object.entries(list)]);
        }),
      changedObjects: () =>
        [1, 2, 3, 5, 7, 11, 15, 40, 62, 63, 70].map(count => {
          const row = Object.fromEntries(Array.from({ length: count }, (_, index) => ["k" + index, index]));
          const rows = JSON.parse(JSON.stringify([row, { ...row, k0: -1 }, row, row]));
          Object.assign(rows[1], { x: 1, y: 2, 0: 3 });
          delete rows[2].k0;
          return rows.map(Object.entries);
        }),
    };
    console.log(JSON.stringify(cases[process.env.CASE]()));
  `,
};

describe("the objects of a compiled program", () => {
  const SECRET = "made-at-run-time";
  const stress = { BUN_JSC_verifyGC: "1", BUN_JSC_evacuateAuxiliaryBlocksAfterEveryFullCollection: "1" };
  let dir: ReturnType<typeof tempDir>;

  async function build(name: string, ...flags: string[]) {
    const built = await run(
      [bunExe(), "build", "--compile", "--aot", "main.mjs", ...flags, "--outfile", name],
      String(dir),
    );
    expect(built).toMatchObject({ exitCode: 0 });
    return built.stderr;
  }
  async function resultOf(name: string, CASE: string, variables: Record<string, string> = {}) {
    const cmd = name === "bun" ? [bunExe(), "main.mjs"] : [join(String(dir), isWindows ? name + ".exe" : name)];
    const { stdout, stderr, exitCode } = await run(cmd, String(dir), { ...bunEnv, CASE, SECRET, ...variables });
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return JSON.parse(stdout);
  }

  beforeAll(async () => {
    dir = tempDir("aot-object-sizes", files);
    await build("plain");
  }, 150_000);
  afterAll(() => dir[Symbol.dispose]());

  test("are smaller with a layout profile, and still hold anything", async () => {
    const before = await resultOf("plain", "nodes", { BUN_JSC_aotLayoutProfilePath: "main.layouts" });
    expect(readFileSync(join(String(dir), "main.layouts"), "latin1")).not.toContain(SECRET);
    expect(await build("packed", "--aot-order=main.layouts")).not.toContain("--aot-order");
    expect(await resultOf("packed", "nodes")).toBeLessThan(before * 0.6);
    expect(await resultOf("packed", "empty")).toBeLessThan(24);
    expect(await resultOf("packed", "changedLists", stress)).toEqual(await resultOf("bun", "changedLists"));
    expect(await resultOf("packed", "misfits")).toEqual(await resultOf("bun", "misfits"));
  }, 150_000);

  test("hold anything with a profile that is wrong", async () => {
    expect(await build("wrong", "--aot-order=wrong.layouts")).not.toContain("--aot-order");
    expect(await resultOf("wrong", "misfits")).toEqual(await resultOf("bun", "misfits"));
  }, 150_000);

  test("take nothing from the profile of another program", async () => {
    expect(await build("other", "--aot-order=other.layouts")).toContain("--aot-order");
  }, 150_000);

  test.each([
    ["parsedEmpty", 16],
    ["parsedPair", 32],
  ])("%s takes %d bytes", async (name, bytes) => {
    expect(Math.round((await resultOf("plain", name)) / 16) * 16).toBe(bytes);
  });

  test.each(["changedLists", "changedObjects"])("%s are as without compiling", async name => {
    expect(await resultOf("plain", name, stress)).toEqual(await resultOf("bun", name));
  });
});
