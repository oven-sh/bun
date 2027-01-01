// Allocates strings, arrays, maps and parsed JSON that stay with their thread.
import { count, measure, parallel, scale } from "./harness.mjs";

function digest(job) {
  const rows = [];
  for (let i = 0; i < 100; i++) rows.push({ id: i, text: `user${(job + i) % 50} wrote post${i % 20} today` });
  const counts = new Map();
  for (const row of JSON.parse(JSON.stringify(rows))) {
    for (const word of row.text.split(" ")) counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts.keys()].sort().join().replace(/\d+/g, "#").length;
}

measure(() =>
  parallel(index => {
    let sum = 0;
    for (let job = index; job < 3200 * scale; job += count) sum += digest(job);
    return sum;
  }),
);
