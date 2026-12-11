// Threads hash, scan, order, merge and look up substrings that another thread resolves, atomizes and takes out of their list.
// Env: BUN_JSC_useJSThreads=1
const flat = text => JSON.parse(JSON.stringify(text));
const wordAt = i => `word${String.fromCharCode(97 + (i % 26)).repeat(20)}${10000 + i}`;
const count = 1500;
const words = Array.from({ length: count }, (_, i) => flat(wordAt(i))).sort();
const numbers = new Map(words.map((word, i) => [word, i]));
const cut = () => words.map((word, i) => flat(`${i % 5 ? "<" : "€"}${word}abc`).slice(1, -3));

function hashOf(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return hash;
}
function endOfLetters(text, i) {
  while (i < text.length && text.charCodeAt(i) >= 97) i++;
  return i;
}
function merge(left, right) {
  let turns = 0;
  for (let i = 0, j = 0; i < count && j < count; turns++) {
    if (left[i] <= right[j]) i++;
    else j++;
  }
  return turns;
}
const state = { parts: cut(), changing: cut(), isDone: false };
function read() {
  let wrong = 0;
  do {
    const parts = state.parts;
    const seen = new Map();
    for (let i = 0; i < count; i++) {
      const part = String(parts[i]);
      seen.set(part, (seen.get(part) ?? 0) + 1);
      const ahead = (i + 700) % count;
      const other = String(parts[ahead]);
      if (hashOf(other) !== hashOf(String(words[ahead])) || endOfLetters(other, i & 3) !== 24 || numbers.get(other) !== ahead || other < part !== ahead < i) wrong++;
    }
    if (seen.size !== count || merge(state.parts, words) !== 2 * count - 1 || merge(state.changing, words) < count) wrong++;
  } while (!Atomics.load(state, "isDone"));
  return wrong;
}
const threads = [new Thread(read), new Thread(read), new Thread(read)];
for (let round = 0; round < 30; round++) {
  const names = {};
  for (const part of (state.parts = cut())) names[part] = round;
  const list = (state.changing = Array.from(words, (_, i) => i + 0.5));
  cut().forEach((part, i) => (list[i] = part));
  while (list.length > 1100) round & 1 ? list.pop() : list.shift();
  Bun.gc(round % 10 === 0);
}
Atomics.store(state, "isDone", true);
console.log(threads.map(thread => thread.join()));
