// Looks up every word of `size` files in one cache, which starts empty. A miss splits the word at its capitals, as a spelling
// checker does. Each Worker has a cache of its own.
import { counter, lines, read, size, startClock, stopClock, sum } from "./lib/harness.mjs";
import { sharedInts, startPool } from "./lib/pool.mjs";
import { endOfWord, hashOf } from "./lib/text.mjs";
import { threadPerCore } from "./lib/threads.mjs";

const paths = lines("files.txt").slice(0, size);
const cache = new Map();

function analyze(word) {
  const parts = [];
  let score = 0;
  for (let i = 1, start = 0; i <= word.length; i++) {
    if (i === word.length || (word.charCodeAt(i) < 97 && word.charCodeAt(i - 1) >= 97)) {
      const part = word.slice(start, i).toLowerCase();
      parts.push(part);
      score += hashOf(part) & 15;
      start = i;
    }
  }
  return { parts, score };
}

function work(next) {
  let total = 0;
  for (let file; (file = next()) < size;) {
    const text = read(paths[file]);
    for (let i = 0; i < text.length; i++) {
      const end = endOfWord(text, i);
      if (end === i) continue;
      const word = text.slice(i, end);
      const entry = cache.get(word) ?? cache.getOrInsert(word, analyze(word));
      total += entry.score + entry.parts.length;
      i = end;
    }
  }
  return total;
}

let totals;
if (VARIANT === "workers") {
  const pool = await startPool(next => work(() => Atomics.add(next, 0, 1)));
  startClock();
  totals = await Promise.all(pool.each(sharedInts(1)));
} else {
  startClock();
  totals = VARIANT === "serial" ? [work(counter())] : threadPerCore(work).map(thread => thread.join());
}
stopClock(() => sum(totals));
