// Each action has the same result with little room as with much, or else it throws.
import { digest, leave, MB, refused, release, report } from "./room.mjs";

const bytes = Buffer.alloc(48 * MB, "abcD");
const text = bytes.toString();
const listOf = (item, count) => `[${Buffer.alloc((item.length + 1) * count, item + ",")}7]`;
const [lists, zeros] = [listOf("[]", 3e6), listOf("0", 1e6)];
const numbers = Array.from({ length: MB }, (_, n) => ((n * 7919) % 1000) + 0.5);
function replaceEntries() {
  const cache = Array.from({ length: 3e4 }, (_, id) => ({ id, name: "entry " + id }));
  for (let id = 0; id < 2e6; id++) cache[(id * 7919) % cache.length] = { id, name: "entry " + id };
  return cache.every(({ id, name }) => name === "entry " + id);
}
function replaceBuffers() {
  const cache = Array.from({ length: 2000 }, () => new Uint8Array(4000));
  for (let n = 0; n < 6e4; n++) cache[n % cache.length] = new Uint8Array(4000).fill(n);
  return cache.every((x, n) => x[3999] === (58e3 + n) % 256);
}
const actions = [
  () => digest(Buffer.from(bytes)),
  () => digest(Buffer.from(text, "base64")),
  () => digest(new TextEncoder().encode(text)),
  () => digest(bytes.toString("hex")),
  () => digest(new TextDecoder().decode(bytes)),
  () => digest("ab".repeat(24 * MB)),
  () => digest(text.toLowerCase()),
  () => digest([text, text].join()),
  () => JSON.parse(lists).at(-1),
  () => Object.keys(JSON.parse(zeros)).at(-1),
  () => Object.entries(JSON.parse(zeros)).length,
  () => digest(numbers.sort()),
  () => digest(numbers.sort((a, b) => b - a)),
  () => digest(new Float64Array(numbers).sort()),
  replaceEntries,
  replaceBuffers,
];

leave(32);
const firsts = actions.map(action => {
  try {
    return action();
  } catch (error) {
    return refused(error);
  }
});
release();
actions.forEach((action, n) => report(n, firsts[n], action()));
