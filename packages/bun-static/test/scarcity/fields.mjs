import { peak } from "./peak.mjs";

const kept = [];
for (let n = 0; n < 250e3 * process.argv.length; n++) {
  const line = JSON.stringify({ id: String(n).padStart(36, "0"), note: "a note ".repeat(30) });
  kept.push(JSON.parse(line).id);
}
console.log(kept.every((id, n) => +id === n) && peak());
