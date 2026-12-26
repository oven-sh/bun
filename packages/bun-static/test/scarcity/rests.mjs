// With an alias, a document stays in the engine, which lists its indices as runs. This has to remain a closed program.
import { peak } from "./peak.mjs";

const keys = [];
for (let n = 0; n < 4200 + 1e5 * process.argv[3]; n++) if (n % 99 !== 5 && n % 99 !== 7) keys.push(n);
keys.push(2 ** 32 - 2, -2);
let hash = 0;
for (const source of ["{a: &x [], " + keys.map(key => key + ": " + key) + ", b: *x}", "[&x [], *x, 3]"]) {
  const record = Bun.YAML.parse(source);
  const { a, 0: first, 6: single, 9: inner, ...rest } = record;
  const text = JSON.stringify([a, first, single, inner, rest, { z: 1, ...record }, Object.assign({ 5: 1 }, record)]);
  for (let n = 0; n < text.length; n++) hash = (hash * 31 + text.charCodeAt(n)) | 0;
}
console.log(hash, peak());
