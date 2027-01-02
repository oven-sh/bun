// What test/harden/types.ts has found. Each program is trained without "late", and then has to do what Bun does with it.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

const PROGRAMS: Record<string, string> = {
  "a comparison with a product does not prove its operand a number": `
    const same = hide(x => Object.is(x, -x));
    for (let n = 0; n < 2000; n++) same(n / 4);
    if (late) console.log([true, {}, "1", null].map(x => same(x)));`,
  "a constant that is no integer, for a field where a profile expects one": `
    // BUN_STATIC_PACK_ALL=7
    const all = [];
    ${[..."abcdefghijkl"].map((key, n) => `function ${key}(x) { return { ${key}: x }; } hide(${key}); for (let n = 0; n < 2000; n++) all[${n}] = ${key}(${[0.5, NaN, 1e21][n % 3]});`).join("\n")}
    console.log(hide(all));`,
  "a generator whose parameters always throw": `
    function* early({ [b]: a }, b) { yield a; }
    async function* alsoEarly({ [b]: a }, b) { yield a; }
    for (const f of [early, alsoEarly]) try { f({}); } catch (error) { console.log(error.name); }`,
  "subarray calls the constructor of a later prototype": `
    class Tagged extends Uint8Array { constructor(...all) { super(...all); this.tag = typeof all[0]; } }
    const bytes = new Uint8Array(2);
    Object.setPrototypeOf(bytes, Tagged.prototype);
    if (late) console.log(bytes.subarray(1).tag);`,
  "a long chain of spreads": `
    const o0 = { a: 1 };
    ${Array.from({ length: 4000 }, (_, n) => `const o${n + 1} = hide(${n % 7}) ? { ...o${n}, k${n}: { late } } : { a: 2 };`).join("\n")}
    console.log(o4000);`,
  "a computed key finds a getter for the constructor of functions": `
    if (late) Object.defineProperty(hide(Function.prototype), "constructor", { get() { return this("s"); } });
    const twice = x => x + x;
    for (let n = 0; n < 2000; n++) hide(twice(n));
    if (late) console.log(twice[hide("constructor")]);`,
  "each require of a module sees its new prototype": `
    if (late) Object.setPrototypeOf(require("./other.mjs"), { inherited: () => "s" });
    console.log(require("./other.mjs").inherited?.());`,
  "an heir of a module runs its getters": `
    // BUN_STATIC_DOUBT=1
    console.log(Object.create(require("./other.mjs")).own);`,
  "a profile has a pattern that is nested too deeply": `
    for (const depth of [2e4, 5e4, 5e5])
      try { new RegExp("(?:".repeat(depth) + "a" + ")".repeat(depth)).test("a"); } catch {}`,
  "await using only awaits what an asynchronous disposer returns": `
    const thenable = name => () => ({ then: go => go(console.log(name)) });
    for (const early of [undefined, null, thenable("asynchronous")]) {
      await using a = { [Symbol.asyncDispose]: early, [Symbol.dispose]: thenable("synchronous") }, b = null;
    }
    for (const bad of [{}, { [Symbol.asyncDispose]: 1 }]) try { await using a = bad; } catch (error) { console.log(error.name); }`,
  "an asynchronous generator goes on with another prototype": `
    async function* count() { await 0; yield 1; yield 2; throw 3; }
    for (const holderOf of [steps => steps, Object.getPrototypeOf]) {
      const steps = hide(count)(), { next } = steps, early = [steps.next(), steps.next()];
      Object.setPrototypeOf(holderOf(steps), null);
      console.log(await Promise.allSettled([...early, next.call(steps), next.call(steps)]), Reflect.ownKeys(steps));
    }`,
  "a private field of a built-in is set by another name": `
    class Stamp extends (function (o) { return o; }) { #p = { x: 5 }; static x(o) { return o.#p.x; } static set(o, x) { o.#p = x; } }
    // Later:
    new Stamp(Math);
    const read = hide(isLate => (isLate && Stamp.set(hide(Math), 1.5), Stamp.x(Math)));
    for (let n = 0; n < 2000; n++) read(false);
    console.log(read(late));`,
  "Array.from takes a collection without an iterator for a list": `
    class Listed extends Map {}
    Object.assign(Listed.prototype, { [Symbol.iterator]: null, length: 1, 0: 1.5 });
    const read = hide(isLate => { let last; (isLate ? Array.from(new Listed()) : [[1]]).forEach(x => { last = x.length; }); return last; });
    for (let n = 0; n < 2000; n++) read(false);
    console.log(read(late));`,
  "a setter sees an instance before its later fields": `
    let sets;
    const first = o => o.b?.[0];
    class Early { a = sets && (this.s = 1); b = [1]; set s(_) { console.log(first(this)); } }
    const read = hide(isLate => ((sets = isLate), first(new Early())));
    // Later:
    for (let n = 0; n < 2000; n++) read(false);
    console.log(read(late));`,
  "toString of arrays reads the tag of what cannot be joined": `
    const o = { get [Symbol.toStringTag]() { return "Tagged"; }, show: [].toString };
    if (late) console.log(o.show());`,
  "a method is read although an argument always throws": `
    const o = { get m() { return console.log("read"), x => x; } };
    const cold = hide(() => { try { hide(() => o.m(v))(); } catch {} return; let v; });
    if (late) cold();`,
  "a loop whose first test is known has one entry": `
    function drain(isFirst, q) { let go; if (isFirst) go = true; else go = q.n > 0; while (go) { q.n--; go = q.n > 0; } return q.n; }
    const once = hide(() => drain(true, { n: 1 }));
    // Later:
    for (let n = 0; n < 2000; n++) once();
    console.log(once());`,
  "no field takes the place of a pattern's lastIndex": `
    // BUN_STATIC_DOUBT=1
    const pattern = /s/g;
    try { new (class extends (function (o) { return o; }) { lastIndex = 2; })(pattern); } catch (error) { console.log(error.name); }
    console.log(pattern.lastIndex, pattern.exec("sas").index);`,
  "nor does it by a cache, a plan or a profile": `
    function Given(o) { return o; }
    const makers = hide([
      ${["lastIndex = 2", "lastIndex", "a = 1; lastIndex = 2; b = 3", '[hide("last") + "Index"] = 2'].flatMap(fields => ["Given", "RegExp"].map(base => `class extends ${base} { ${fields} }`))}
    ]);
    function stamp(Maker, o) { try { return new Maker(o).lastIndex; } catch (error) { return [error.message, o.lastIndex, Object.keys(o)]; } }
    for (let n = 0; n < 2000; n++) for (const Maker of makers) stamp(Maker, /s/g);
    Object.assign(Object.setPrototypeOf(/s/g, {}), { lastIndex: 1 });
    if (late) for (const Maker of makers) for (const o of [/s/g, /s/g, Object.assign(/s/, { c: 1 }), new Map(), {}]) console.log(stamp(Maker, o));`,
  "the audit takes the address of the image for a number too": `
    // BUN_STATIC_AUDIT=1
    const sum = hide(x => ((a, b = x) => a + a)(0x50000000) + ((a, b = x) => a + a)(0x30000000));
    for (let n = 0; n < 2000; n++) sum(n);
    console.log(sum(1));`,
  "iterating arguments converts their length": `
    const list = (function () { return arguments; })(1, 2, 3);
    list.length = { valueOf: () => 2 };
    if (late) console.log([...list].length);`,
};

describe.concurrent.skipIf(!hasTier)("types", () => {
  test.each(Object.keys(PROGRAMS))("%s", async name => {
    const [body, top = ""] = PROGRAMS[name].split("// Later:").reverse();
    using directory = tempDir("bun-static-types", {
      "other.mjs": "export const own = process.argv.length;",
      "main.mjs": `const hide = x => { try { throw x; } catch (hidden) { return hidden; } };
        ${top} setTimeout(async late => { ${body} }, 0, process.argv[2] === "late");`,
    });
    const switches = PROGRAMS[name].matchAll(/(BUN_STATIC_\w+)=(\w+)/g).map(match => match.slice(1));
    const env = { ...bunEnv, ...Object.fromEntries(switches) };
    async function run(...cmd: string[]) {
      if (isASAN) cmd.unshift("setarch", "-R");
      await using proc = Bun.spawn({ cmd, cwd: `${directory}`, stderr: "pipe", env });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ exitCode, stderr: exitCode ? stderr : "" }).toEqual({ exitCode: 0, stderr: "" });
      return stdout;
    }
    const build = [
      bunExe(),
      join(import.meta.dir, "../cli.ts"),
      ..."bundle.mjs --no-bundle -o main --without inference --sealed".split(" "),
    ];
    await run(bunExe(), "build", "main.mjs", "--target=bun", "--outfile=bundle.mjs");
    await run(...build, "--record", "profile");
    await run("./main");
    await run(...build, "--profile", "profile");
    expect(await run("./main", "late")).toBe(await run(bunExe(), "bundle.mjs", "late"));
  });
});
