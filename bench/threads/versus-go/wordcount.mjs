// Counts the words of `size` files into one map for each core, and merges the maps.
import { counter, elapsed, extra, lines, read, size, startClock, stopClock, sum } from "./lib/harness.mjs";
import { sharedInts, startPool } from "./lib/pool.mjs";
import { endOfWord, hashOf, mix } from "./lib/text.mjs";
import { threadPerCore } from "./lib/threads.mjs";

const paths = lines("files.txt").slice(0, size);

function add(counts, word, count) {
  const known = counts.get(word);
  if (known) known.count += count;
  else counts.set(word, { count });
}

function countWords(next) {
  const counts = new Map();
  for (let file; (file = next()) < size;) {
    const text = read(paths[file]);
    for (let i = 0; i < text.length; i++) {
      const end = endOfWord(text, i);
      if (end > i) add(counts, text.slice(i, end), 1);
      i = end;
    }
  }
  return counts;
}

const finish = total => stopClock(() => sum(Array.from(total, ([word, { count }]) => mix(hashOf(word), count))));

if (VARIANT === "serial") {
  startClock();
  finish(countWords(counter()));
} else if (VARIANT === "workers") {
  // One string and one typed array are cheaper to send than a Map.
  const pool = await startPool(next => {
    const counts = countWords(() => Atomics.add(next, 0, 1));
    return { words: [...counts.keys()].join(" "), counts: Int32Array.from(counts.values(), entry => entry.count) };
  });
  startClock();
  const total = new Map();
  const merge = part => {
    extra.beforeMerge ??= elapsed();
    const words = part.words.split(" ");
    for (let i = 0; i < part.counts.length; i++) add(total, words[i], part.counts[i]);
  };
  await Promise.all(pool.each(sharedInts(1)).map(part => part.then(merge)));
  finish(total);
} else {
  startClock();
  const threads = threadPerCore(countWords);
  const total = threads.pop().join();
  extra.beforeMerge = elapsed();
  for (const thread of threads) for (const [word, { count }] of thread.join()) add(total, word, count);
  finish(total);
}
