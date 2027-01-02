import { peak } from "./peak.mjs";

// These become ropes while the heap grows, and are all read afterwards.
const [prefix, texts] = [process.argv[2].repeat(75).toUpperCase(), []];
for (let n = 0; n < 8e5 * process.argv[3]; n++) texts.push(prefix + n);
let hash = 0;
for (const text of texts) hash = (hash * 31 + text.indexOf("7")) | 0;
console.log(`${hash}`, peak());
