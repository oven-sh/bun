// Batches go through a shared queue, and whoever takes one sorts it. Objects that die on another thread.
import { Random, hashOf, mix, run } from "./common.mjs";

const jobs = 30000;
const lock = new Lock();
const queue = new Array(64).fill(null);
let sent = 0;
function digest(batch) {
  if (batch === null) return 0;
  batch.sort((a, b) => a.time - b.time);
  return batch.reduce((hash, message) => mix(hash, hashOf(message.subject)), 0);
}
run(jobs, job => {
  const random = new Random(job);
  const batch = [];
  for (let i = 0; i < 150; i++)
    batch.push({ time: random.below(5000) * 256 + i, subject: "re: " + random.below(99999) });
  const taken = lock.hold(() => {
    const index = sent++ % queue.length;
    const oldest = queue[index];
    queue[index] = batch;
    return sent === jobs ? [oldest, ...queue] : [oldest];
  });
  return taken.reduce((sum, each) => (sum + digest(each)) | 0, 0);
});
