import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunExe, tempDir } from "../../../test/harness";
import { hasTier, run } from "./comparing";

// The other tests run programs that have a stock, once build.ts has made those.
describe.concurrent.skipIf(!hasTier)("a stock of the prelude", () => {
  const directory = tempDir("bun-static-stock", {});
  beforeAll(async () => {
    const command = [bunExe(), join(import.meta.dir, "../src/parts/stock/compile.ts"), ".", "0"];
    expect(await run(command, `${directory}`)).toMatchObject({ exitCode: 0 });
  });
  afterAll(() => directory[Symbol.dispose]());

  async function link(program: string, modules: string[] = [], without: string[] = []) {
    const { systemLibrary } = await import("../src/system");
    const { fixed } = await import("../src/parts/front");
    const { likelyValues } = await import("../src/parts/lower");
    const { linkStock } = await import("../src/parts/stock/link");
    const library = systemLibrary(program);
    const source = library.source + program;
    const system = { modules: library.modules, members: library.members, end: library.source.length };
    const order = { script: "/main.js", words: [], without, system };
    const values = [...fixed("p"), ...likelyValues(source, true, true), "-12345678901234567890123n"];
    const named = Array.from(source.matchAll(/__module\("([^"]+)"\)/g), ([, name]) => name);
    const needs = { values, modules: [...new Set([...named, ...modules])].sort(), members: [] };
    return { source, order, needs, linked: linkStock(`${directory}`, source, order, needs) as any };
  }
  /** Their paths may differ, since several can lead to one. A stock has no ShadowRealm, like the engine. */
  const countBuiltins = ({ image }: any) =>
    [...image.strings.keys()].filter(text => /^\["(?!ShadowRealm)/.test(text)).length;

  test.each([
    "console.log(1);",
    'new HTMLRewriter(); Bun.markdown; "a".blink();',
    "e instanceof WebAssembly.RuntimeError;",
    "globalThis.__annotations;",
    "Atomics.add(list, 0, 1);",
    'import("node-fetch");',
    '__module("node:dgram"); __module("bun:ffi");',
    'import("node-fetch");',
  ])("has no more for %s than a prelude of its own", async program => {
    const { PreludeCompiler } = await import("../src/parts/helpers");
    const { source, order, needs, linked } = await link(program);
    expect(linked).toBeObject();
    const compiler = new PreludeCompiler(source, order);
    try {
      compiler.tell(needs);
      const [data, code] = [await compiler.result("data"), await compiler.result("code")];
      expect(countBuiltins(linked.data)).toBe(countBuiltins(data));
      expect([...linked.data.addresses.keys()]).toEqual([...data.addresses.keys()]);
      expect(linked.data.image.bytes.length).toBeLessThan(1.02 * data.image.bytes.length);
      expect(linked.code.order.length).toBeLessThan(1.03 * code.order.length);
    } finally {
      compiler.stop();
    }
  });

  test.each(["e instanceof RangeError;", "__publicField;", "o.runInThisContext;"])("fits %s", async program => {
    expect((await link(program)).linked).toBeObject();
  });

  test("has no shortcut for the ticks of a program with hooks", async () => {
    const [plain, hooked] = [(await link("")).linked.data, (await link("createHook;")).linked.data];
    expect([...plain.shortcuts.values()]).toContain("next_tick");
    expect([...hooked.shortcuts.values()]).not.toContain("next_tick");
    expect(hooked.addresses.get("queueTick")).not.toBe(plain.addresses.get("queueTick"));
  });

  test.each([
    ["Bun.deepMatch;", [], [], "matchesPrivately"],
    ["o.__slot_path;", [], [], "__slot_"],
    ["", ["node:net"], [], "node:net"],
    ["", ["node:_stream_wrap"], [], "node:_stream_wrap"],
    ["", [], ["stack"], "--without stack"],
  ])("does not fit %j %j %j", async (program, modules, without, reason) => {
    expect((await link(program, modules, without)).linked).toBe(reason);
  });
});
