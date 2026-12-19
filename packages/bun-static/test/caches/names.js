// Keys that the program does not mention, some of which are in use before a document has them.
import { note, pick, random, report } from "./common.js";

const nameOf = n => ["q", "$", "é", "ĝ", "7", "q".repeat(28)][n % 6] + (n + 400).toString(36);
const [early, map] = [new Proxy({}, {}), new Map()];
const kept = [];
for (let round = 0; round < 6000; round++) {
  const name = () => nameOf(random(6 + (round >> 2)));
  if (!random(3)) early[name()] = round;
  map.set(name(), round);
  const spelled = key => (random(9) ? key : key.slice(0, -1) + "\\u00" + key.charCodeAt(key.length - 1).toString(16));
  const keys = Array.from({ length: random(50) ? random(6) : 90 }, name);
  const o = JSON.parse(`{${keys.map((key, n) => `"${spelled(key)}":${n}`)}}`);
  kept[random(50)] = o;
  for (const key of [...keys, ...Object.keys(o)])
    note(() => [o[key], early[key], map.get(key), key in o, pick(kept)?.[key], keys.indexOf(key), key + key].join());
  (delete o[pick(keys)], (o[name()] = round));
  note(() => JSON.stringify({ ...pick(kept), ...o }));
  if (round % 200 === 0) report(round);
}
console.log(
  kept
    .slice(0, 3)
    .map(o => Object.keys(structuredClone(o)).join())
    .join(),
);
