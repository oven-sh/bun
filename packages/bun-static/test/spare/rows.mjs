// Keeps rows of some kind, which are built either piece by piece or in a way that leaves nothing to spare.
// Prints a sum of their contents, and the megabytes that they take.
import { readFileSync } from "node:fs";

const [kind, way] = process.argv.slice(2);
const isTight = way === "tight";
const megabytes = () => parseInt(readFileSync("/proc/self/status", "latin1").split("RssAnon:")[1]) / 1024;

function keep(count, make, read) {
  const [rows, before] = [[], megabytes()];
  for (let n = 0; n < count; n++) rows.push(make(n));
  console.log(megabytes() - before);
  console.log(rows.reduce((sum, row) => (31 * sum + read(row)) % 1e9, 0));
}

function list(n) {
  const items = [];
  while (items.length < (n & 1 ? 18 : 66)) items.push(n + items.length / 8);
  return isTight ? Float64Array.from(items) : items;
}
function text(n) {
  const cell = `<td>${1e6 + n}</td>`;
  if (isTight) return cell.repeat(36);
  let all = "";
  while (all.length < 36 * cell.length) all += cell;
  return all;
}
const states = Array.from({ length: 20 }, (_, n) => `${n} of the shipments have been delayed. `.repeat(6));
function state(n) {
  const text = states[n % states.length];
  return isTight ? text : `${JSON.parse(`["${text}"]`)[0]}`;
}
const patterns = [];
function pattern(n) {
  const source = `^/items/${n % 3000}/[a-z]+$`;
  return new RegExp(isTight ? (patterns[n % 3000] ??= new RegExp(source)) : source);
}

if (kind === "lists") keep(2e5, list, items => items.length + items[17] * 8);
if (kind === "texts") keep(1.6e5, text, text => text.length + text.charCodeAt(570));
if (kind === "values") keep(4e5, state, text => text.length + text.charCodeAt(0));
if (kind === "patterns") keep(4e5, pattern, pattern => pattern.source.length + +pattern.test("/items/7/a"));
