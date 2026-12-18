// Weak collections that get garbage for a long time, beside entries that stay. The heap has to level off, and those have to last.

import { join } from "node:path";
import { build, canStress, count, crashOf, directory, modes, randomOf, run } from "./harness";

const KEYS = [
  "const key = { n, load: K }",
  "const key = { n, load: K, me: null }; key.me = key; sum += key.me.n",
  "const ring = { key: { n, load: K }, me: null }; ring.me = ring; const { key } = ring.me",
  "const key = { n, load: K, tree: null }; key.tree = tree(20, key); sum += key.tree.up.n",
  "const key = { n, load: K, before: n % 50 ? last : null }; last = key; sum += key.before?.n ?? 0",
  "const key = { n, load: K, after: null }; if (n % 50 && last) last.after = key; sum += last?.after?.n ?? 0; last = key",
  "const key = { n, load: K, world, tree: null }; key.tree = tree(8, key); sum += key.world.n + key.tree.up.n",
];
const VALUES = ["0", "key", "[key]", "tree(3, null)", "tree(3, key)", "world", "() => key"];

/** Each takes about so many bytes. */
const LOADS = [
  (bytes: number) => `("" + n).padEnd(${bytes}, "x")`,
  (bytes: number) => `Array.from({ length: ${Math.ceil(bytes / 500)} }, () => ("" + n).padEnd(480, "x"))`,
  (bytes: number) => `Array.from({ length: ${Math.ceil(bytes / 250)} }, () => [("" + n).padEnd(180, "x")])`,
  (bytes: number) => `[tree(${Math.ceil(bytes / 50)}, null)]`,
];

export function generate(seed: number) {
  const below = randomOf(seed);
  const pick = <T>(items: T[]) => items[below(items.length)];
  const [bytes, isInKey, mode] = [pick([0, 0, 200, 4e3, 3e4, 1e5, 2e5]), below(2), pick(modes)];
  const load = (isHere: unknown) => (isHere && bytes ? pick(LOADS)(bytes) : '""');
  const when = ["true", ...Array.from({ length: below(3) }, () => pick(["true", "true", "n % 7 === 0", "n < 5000"]))];
  const source = `import { readFileSync } from "node:fs";
const steps = +process.argv[2];
function tree(n, up) {
  const node = { n, up, left: null, right: null };
  if (n > 2) ((node.left = tree(n >> 1, node)), (node.right = tree(n >> 1, node)), (sum += node.left.up.n + node.right.n));
  return node;
}
let [sum, last] = [0, null];
const [world, kept] = [tree(Math.min(steps, ${pick([4, 4, 2e4, 2e5])}), null), []];
${when.map((_, m) => `const weak${m} = new WeakMap();`).join("\n")}
const [others, lasting, recent] = [${pick(["weak0", "new WeakMap()"])}, [], []];
for (let n = 0; n < ${pick([0, 0, 500, 5e4])} + (steps >> 30); n++) others.set((lasting[n] = { n }), null);
function verify(key) {
  const { n } = key;
  ${when.map((test, m) => `if (${test}) { const v = weak${m}.get(key); if (v.n !== n) throw n; sum += v.load.length + key.load.length + (v.more === last); }`).join("\n  ")}
}
function step(n) {
  ${pick(KEYS).replace("K", load(isInKey))};
  ${when.map((test, m) => `if (${test}) weak${m}.set(key, { n, load: ${load(!isInKey && !m)}, more: ${pick(VALUES)} });`).join("\n  ")}
  for (let k = 0; k < ${bytes > 200 ? pick([0, 0, 20]) : 0}; k++) weak0.set((recent[(20 * n + k) % 500] = { n }), null);
  const at = n % ${Math.min(pick([1, 100, 2e4]), Math.ceil(1e7 / (bytes + 500)))};
  if (kept[at]) verify(kept[at]);
  kept[at] = key;
  if (world.up === key) world.up = last;
}
for (let n = 0; n < steps; n++) step(n);
if (!lasting.every(key => others.has(key)) || !recent.every(key => weak0.has(key))) throw "a lost entry";
console.log(/VmHWM:\\s*(\\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] >> 10, sum);
`;
  return { source, bytes, mode };
}

export async function leaks(seed: number, cwd: string) {
  const { source, bytes, mode } = generate(seed);
  const [file, exe] = [join(cwd, "program.js"), join(cwd, "program")];
  await Bun.write(file, source);
  const built = await build(file, exe, mode, false, ["2000"]);
  const steps = Math.round((canStress ? 2e7 : 4e9) / (bytes + 400));
  const result = built.code
    ? built
    : await run([exe, `${steps}`], cwd, canStress ? { BUN_STATIC_STRESS: `${seed}` } : {}, 200e3);
  const megabytes = parseInt(result.stdout);
  (count("programs with weak garbage"), count("weak keys", steps));
  if (!result.code && (canStress || megabytes < Number(process.env.MEGABYTES ?? 1000))) return;
  const saved = join(directory, `leaks-${seed}.js`);
  (await Bun.write(saved, source), count("findings"));
  console.log(result.code ? (crashOf(result) ?? `exit ${result.code}`) : `${megabytes} MB`, mode, steps, saved);
}
