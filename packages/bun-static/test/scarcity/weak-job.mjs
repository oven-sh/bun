// What only WeakRefs lead to, or what a registry would let go of. The owners die long after the last allocation.
import { work } from "./dropped.mjs";

const [period, how, home] = process.argv.slice(2);
const [owners, refs, parts] = [[], [], new Map()];
const registry = new FinalizationRegistry(key => parts.delete(key) && parts.size === 40 && process.exit(7));
const rows = () => Array.from({ length: 2e4 }, (_, n) => ({ id: n, name: "row number " + n, tags: [n, n + 1] }));

function step(n) {
  if (how === "registry") (parts.set(n, rows()), registry.register(owners[n % 10], n));
  else owners[n % 10].push(home === "engine" ? new Blob([new Uint8Array(25e5).fill(n)]) : rows());
  if (n < 129) return void setTimeout(step, 1, n + 1);
  console.log(owners.length);
  setInterval(work, +period).unref();
  setTimeout(() => owners.fill(refs.every(ref => ref.deref())), 4000);
  setTimeout(() => console.log(JSON.stringify([owners, [...parts]])), 1e5);
}
setTimeout(() => {
  for (let n = 0; n < 10; n++) owners.push(home === "engine" ? Bun.TOML.parse("list = []").list : []);
  if (how !== "registry") for (const owner of owners) refs.push(new WeakRef(owner));
  step(0);
}, 1);
