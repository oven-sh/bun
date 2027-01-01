// A build graph: each of `size` tasks waits for three earlier ones, merges their records through a Map and sorts them.
import { lines, size, startClock, stopClock } from "./lib/harness.mjs";
import { churn, hashOf, mix } from "./lib/text.mjs";
import { needThreads } from "./lib/threads.mjs";

const words = lines("words.txt");
const inputsOf = i => (i < 64 ? [] : [1, 8, 29].map(k => (i & ~63) - 64 + ((i + k) & 63)));

function build(i, inputs) {
  const scores = new Map();
  for (const input of inputs) for (const { name, score } of input) scores.set(name, (scores.get(name) ?? 0) + score);
  for (let k = 0; k < 500; k++) scores.set(words[(i * 7919 + k * 31) % words.length] + ".o", k);
  return Array.from(scores, ([name, score]) => ({ name, score: (churn(score ^ i, 4) >> 8) & 65535 }))
    .sort((a, b) => a.score - b.score || (a.name < b.name ? -1 : 1))
    .slice(0, 500);
}

if (VARIANT === "threads") needThreads(size);
startClock();
let results = [];
if (VARIANT === "serial")
  for (let i = 0; i < size; i++)
    results.push(
      build(
        i,
        inputsOf(i).map(j => results[j]),
      ),
    );
else {
  const threads = [];
  for (let i = 0; i < size; i++) {
    const inputs = inputsOf(i).map(j => threads[j]);
    threads.push(
      new Thread(() =>
        build(
          i,
          inputs.map(thread => thread.join()),
        ),
      ),
    );
  }
  results = threads.map(thread => thread.join());
}
stopClock(() => results.reduce((h, r) => r.reduce((h, e) => mix(mix(h, hashOf(e.name)), e.score), h), 0));
