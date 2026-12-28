import { execFileSync } from "node:child_process";
import { deserialize, serialize } from "node:v8";
import { peak } from "./peak.mjs";

// Long strings that both heaps have, and let go of in any order.
const [name, scale] = [process.argv[2], +process.argv[3]];
let [seed, sum] = [+(process.argv[4] ?? 1), 0];
const below = count => (seed = (seed * 48271) % 2147483647) % count;
function note(text) {
  for (let i = text.length - 1; i >= 0; i -= 509) sum = (sum * 31 + text.charCodeAt(i)) | 0;
}
// A repetition takes no room until it is read.
const written = text => (text.includes("\0") ? "" : text);
const fresh = () => written((seed + ["-abc", "-é", "-あ"][below(3)]).repeat(3e3 + below(scale < 1 ? 2e4 : 2e5)));
const hold = data => new MessageEvent("message", { data });
const ours = Array.from({ length: 8 }, fresh);
const theirs = ours.map(hold);
const keys = new Map();
const rest = () => new Promise(resolve => setImmediate(resolve));

if (name === "lifetimes")
  for (let step = 0; step < 1500; step++) {
    const [kind, a, b] = [below(13), below(8), below(8)];
    if (kind < 2) ours[a] = deserialize(serialize(fresh()));
    else if (kind === 2) ours[a] = await new Blob([fresh(), "."]).text();
    else if (kind === 3) ours[a] = "" + theirs[b].data;
    else if (kind === 4) theirs[a] = hold(ours[b]);
    else if (kind === 5) theirs[a] = hold(fresh());
    else if (kind === 6) ours[a] = ours[b].slice(below(2) * below(9000), -1 - below(9000));
    else if (kind === 7) ours[a] += ["x", "ん"][below(2)].repeat(below(5000));
    else if (kind === 8) ours[a] = "y".repeat(below(5000)) + ours[b];
    else if (kind === 9) ours[a] = "" + Object.keys(deserialize(serialize({ [ours[b]]: 1 })))[0];
    else if (kind === 10) sum += keys.size > 5 ? (keys.clear(), 0) : keys.set(ours[a], 1).size;
    else if (kind === 11) (await rest(), below(4) || Bun.gc(true));
    else if (!below(8)) note(execFileSync("cat", { input: ours[a], encoding: "utf8", maxBuffer: 1e8 }));
    for (const text of ours) note(text);
    if (!below(8)) note("" + theirs[b].data);
  }
console.log(sum, peak());
