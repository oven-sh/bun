// A large graph that lives through many collections while it is rewired. Its links are the holders of holders.txt, and things of sizes
// at which the allocator, the shapes and the collector change their ways. A part of it is made during the build.

import { join } from "node:path";
import { build, canStress, count, crashOf, directory, kindOf, modes, randomOf, run, sectionsOf } from "./harness";

export function generate(seed: number, isDynamic: boolean) {
  const below = randomOf(seed);
  const pick = <T>(list: T[]) => list[below(list.length)];
  const near = (...sizes: number[]) => pick(sizes) + below(5) - 2;
  const some = (length: number, item: (n: number) => string) => Array.from({ length }, (_, n) => item(n)).join(", ");
  const wide = () => {
    const [few, many] = [
      near(4, 8, 16, 28, 32, 48, 64, 128, 240, 256, 300),
      near(8, 28, 48, 128, 256, 1024, 2048, 4096),
    ];
    const at = pick([0, few - 1, below(few)]);
    const value = (n: number) => (n === at ? "x" : pick(["count", "count / 3", "name", "x", "null"]));
    const [names, variables] = [some(few, n => `v${n}`), some(few, n => `v${n} = ${value(n)}`)];
    const size = `(count % 64 ? 1 + count % 9 : ${many})`;
    return pick([
      `({ ${some(few, n => `w${n}: ${value(n)}`)} }) >> h.w${at}`,
      `(o => (${some(few, n => `o.w${n} = ${value(n)}`)}, o))({}) >> ({ ...h }).w${at}`,
      `({ ${some(few, n => `w${n}: ${value(n)}`)}, ...{ name, z: x, w${at}: x }, last: name }) >> (mix(h.name + h.last), count & 1 ? h.z : h.w${at})`,
      `({ get g() { return x; }, ${some(few, n => `w${n}: ${value(n)}`)} }) >> (({ ${some(1 + below(few - 1), n => `w${n}`)}, ...rest }) => rest.g)(h)`,
      `({ ...{ name }, ${some(few, n => `w${n}: ${value(n)}`)}, get g() { return x; } }) >> ({ name, ...h }).g`,
      `JSON.parse('{${some(few, n => `"w${n}": "text"`)}}', (k, v) => (k === "w${at}" ? x : v)) >> Object.assign({}, h).w${at}`,
      `[${some(few, value)}] >> h[${at}]`,
      `(() => { const ${variables}; return n => [${names}][n]; })() >> h(${at})`,
      `(() => { let ${variables}; return n => ([${names}] = [${names}])[n]; })() >> h(${at})`,
      `(g => (g.next(), g))((function* () { let ${variables}; for (;;) yield [${names}][${at} + zero]; })()) >> h.next().value`,
      `((...all) => all[${at}]).bind(null, ${some(few, value)}) >> h()`,
      `(function () { return arguments; })(${some(few, value)}) >> h[${at}]`,
      `new Array(${size}).fill(x) >> h.at(-1)`,
      `new Array(${size}).fill(x) >> (h.push(h.shift()), h[0])`,
      `new Array(${size}).fill(x) >> (h.unshift(h.pop()), h[0])`,
      `new Array(${size}).fill(1.5).concat([x], new Array(count % 40).fill(0)) >> h.findLast(y => typeof y !== "number")`,
      `new Map(Array.from({ length: ${size} }, (_, n) => [name + n, x])) >> (([[k, y]]) => (h.delete(k), h.set(k, y), y))(h)`,
      `Object.fromEntries(Array.from({ length: ${size} }, (_, n) => [name + n, x])) >> (([k]) => (y => (delete h[k], (h[k] = y)))(h[k]))(Object.keys(h))`,
      `(o => { for (let n = 0; n < 9; n++) o[KEYS[r(40)]] = name; o.last = x; return o; })({}) >> (delete h[KEYS[r(40)]], h.last)`,
      `({ x, s: name.repeat(${size}), t: "" }) >> ((h.t = h.s.slice(3)), (h.s = h.s.length > 9e4 ? name : h.s + name), mix(h.t), h.x)`,
      `({ x, b: new Float64Array(${size}).fill(count) }) >> (mix("" + h.b.at(-1)), (h.b = h.b.subarray(+(h.b.length > 1))), h.x)`,
      `(keys => ({ keys, w: new WeakMap(keys.map(k => [k, x])) }))(Array.from({ length: ${size} }, () => [name])) >> (y => (h.w.set((h.keys[r(h.keys.length)] = [name]), y), y))(h.w.get(h.keys[0]))`,
      `(k => (weak.set(k, { k, x }), other.set(k, name), k))({ name }) >> (mix(other.get(h)), weak.get(h).x)`,
    ]);
  };
  // The others can be opened only once, or start the engine.
  const holders = sectionsOf("holders.txt", { "!": isDynamic }).holders.filter(
    line => />>(?! h.(next|return))/.test(line) && !/Abort|Event|Suppr/.test(line),
  );
  const links = Array.from({ length: 3 + below(isDynamic ? 24 : 7) }, (_, n) =>
    (below(2) ? wide() : pick(holders)).replaceAll("@", `${n}`).split(" >> "),
  );
  return `let state = ${seed}, digest = 0, count = 0, zero = 0, name = "";
const r = n => ((state = (Math.imul(state, 1664525) + 1013904223) | 0) >>> 8) % n;
const mix = s => void (digest = (Math.imul(digest, 31) + s.length + s.charCodeAt(s.length >> 1) + s.charCodeAt(s.length - 1) * 7 || digest) | 0);
const [weak, other, lasting, KEYS] = [new WeakMap(), new WeakMap(), {}, [${some(40, n => `"key${n}"`)}]];
class Box { #x; constructor(x) { this.#x = x; } get() { return this.#x; } }
${links.map(([wrap, open], n) => `class Link${n} { constructor(x) { this.h = ${wrap}; } get to() { const h = this.h; return ${open}; } }`).join("\n")}
function link(x) { switch (r(${links.length})) { ${links.map((_, n) => `case ${n}: return new Link${n}(x);`).join(" ")} } }
const node = () => ({ name: (name = "node " + (count = (count + 1) % 1e6)), left: null, right: null });
function walk(p, steps) { for (let next; steps-- && (next = r(2) ? p.left : p.right); ) mix((p = next.to).name); return p; }
function change(roots, steps, width) {
  while (steps--) {
    const at = r(width), [p, q] = [walk((roots[at] ??= node()), r(6)), node()];
    switch (r(8)) {
      case 0: case 1: roots[at] = q; break;
      case 2: p.left = link(q), q.right = link(p); break;
      case 3: q.left = link(p), roots[at] = q; break;
      case 4: p.right = link(walk(roots[r(width)] ?? q, 2)); break;
      case 5: q.left = link(q), q.right = link(p); break;
      case 6: q.left = p.right, p.right = link(q); break;
      default: r(2) ? (p.left = null) : (p.name = q.name);
    }
  }
  return roots;
}
const roots = change(new Array(200).fill(null), ${pick([0, 50, 1500])}, 200);
(async () => {
  const scale = +process.argv[3];
  state = process.argv[2] | 0, zero = process.argv.length >> 9;
  for (let round = 0; round < 30; round++) {
    const width = 1 + r(r(3) ? scale : 200);
    while (roots.length < width) roots.push(null);
    if (!r(5)) roots.length = width;
    change(roots, scale, width);
    for (const p of roots) if (p && !r(4)) walk(p, 9);
    console.log(digest);
    await new Promise(f => setTimeout(f, 2));
  }
})();
`;
}

export async function graphs(seed: number, cwd: string) {
  const below = randomOf(-seed);
  const [mode, checks] = [below(4) || !modes.includes("default") ? modes[below(modes.length)] : "default", !below(4)];
  const [source, file, exe] = [generate(seed, mode !== "default"), join(cwd, "program.mjs"), join(cwd, "program")];
  await Bun.write(file, source);
  const report = async (finding: string, how: string, log: string) => {
    const name = join(directory, `${seed}`);
    await Promise.all([Bun.write(name + ".mjs", source), Bun.write(name + ".txt", log)]);
    console.log([finding, mode + (checks ? " --check" : ""), how, name + ".mjs"].join("\t"));
    count("findings");
  };
  const built = await build(file, exe, mode, checks, ["0", "1000"]);
  if (built.code) return report("no build: " + built.stderr.split("\n")[0].slice(0, 80), "", built.stderr);
  count(kindOf(built));
  for (const stress of canStress ? [seed, -seed, ""] : ["", ""]) {
    const scale = stress || checks ? 200 + below(1500) : 5000 + below(60000);
    const args = [`${below(1e6)}`, `${scale}`];
    const expected = await run([process.execPath, file, ...args], cwd);
    if (expected.code) return void count("failed in Bun");
    const actual = await run([exe, ...args], cwd, { BUN_STATIC_STRESS: stress }, 300e3);
    const finding =
      crashOf(actual) ?? (actual.timedOut ? "too slow" : actual.stdout !== expected.stdout && "another result");
    count("changes", 30 * scale);
    if ((checks || canStress) && /out of memory/.test(finding || "")) count("at a limit");
    else if (finding) return report(finding, [stress, ...args].join(" "), actual.stderr);
  }
}
