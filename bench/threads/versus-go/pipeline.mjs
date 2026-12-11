// Finds copied code in `size` files: read and split into paragraphs > tokenize > MinHash > count, with bounded queues between.
import { cores, lines, option, read, size, startClock, stopClock, sum } from "./lib/harness.mjs";
import { startPool } from "./lib/pool.mjs";
import { endOfWord, hashOf, mix } from "./lib/text.mjs";
import { Channel, needThreads } from "./lib/threads.mjs";

function tokenize(block) {
  const tokens = [];
  for (let i = 0; i < block.length; i++) {
    const end = endOfWord(block, i);
    if (end > i) tokens.push(block.slice(i, end));
    i = end;
  }
  return tokens;
}

function fingerprint(tokens) {
  const least = new Int32Array(16).fill(0x7fffffff);
  let previous = 0;
  for (const token of tokens) {
    const hash = hashOf(token);
    let pair = mix(previous >> 1, hash);
    previous = hash;
    for (let k = 0; k < 16; k++) {
      pair = mix(pair, pair >> 15);
      least[k] = Math.min(least[k], pair);
    }
  }
  let result = 0;
  for (let k = 0; k < 16; k++) result = mix(result, least[k]);
  return result;
}

// The stages in the middle as one, for a whole file at a time.
const keysOfFile = text => text.split("\n\n").map(block => fingerprint(tokenize(block)));

const paths = lines("files.txt").slice(0, size);
const copies = new Map();
const count = key => copies.set(key, (copies.get(key) ?? 0) + 1);

if (VARIANT === "serial") {
  startClock();
  for (const path of paths) for (const block of read(path).split("\n\n")) count(fingerprint(tokenize(block)));
} else if (VARIANT === "workers") {
  const pool = await startPool(text => new Int32Array(keysOfFile(text)));
  startClock();
  let next = 0;
  const feed = async () => {
    while (next < size) for (const key of await pool.run(read(paths[next++]), 4)) count(key);
  };
  await Promise.all(Array.from({ length: 4 * cores }, feed));
} else {
  const stage = (from, length, transform) => {
    const to = new Channel(256);
    const work = () => {
      for (let item; (item = from.receive()) !== undefined;) to.send(transform(item));
    };
    const threads = Array.from({ length: Math.max(1, length) }, () => new Thread(work));
    new Thread(() => {
      for (const thread of threads) thread.join();
      to.close();
    });
    return to;
  };
  needThreads(cores + 4);
  startClock();
  const texts = new Channel(256);
  new Thread(() => {
    for (const path of paths) {
      if (option === "batched") texts.send(read(path));
      else for (const block of read(path).split("\n\n")) texts.send(block);
    }
    texts.close();
  });
  if (option === "batched") {
    const batches = stage(texts, cores, keysOfFile);
    for (let keys; (keys = batches.receive()) !== undefined;) for (const key of keys) count(key);
  } else {
    const keys = stage(stage(texts, cores >> 1, tokenize), cores >> 1, fingerprint);
    for (let key; (key = keys.receive()) !== undefined;) count(key);
  }
}
stopClock(() => sum(Array.from(copies, ([key, n]) => mix(key, n))));
