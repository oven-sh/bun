// The main thread hands jobs to the others through a queue with a Lock and a Condition.
import { count, measure, scale } from "./harness.mjs";

const jobs = 10_000 * scale;
const newJob = id => ({ id, rounds: 5000 });

function run(job) {
  let hash = job.id;
  for (let i = 0; i < job.rounds; i++) hash = ((hash << 5) ^ (hash >> 3) ^ i) & 0xffffff;
  return hash;
}

function drain(take) {
  let sum = 0;
  for (let job; (job = take());) sum += run(job);
  return sum;
}

measure(() => {
  const queue = [];
  if (THREADS) {
    const lock = new Lock();
    const notEmpty = new Condition();
    const take = () =>
      lock.hold(() => {
        while (queue.length === 0) notEmpty.wait(lock);
        return queue.shift();
      });
    const threads = Array.from({ length: count }, () => new Thread(drain, take));
    for (let id = 0; id < jobs + count; id++) {
      lock.hold(() => {
        queue.push(id < jobs ? newJob(id) : null);
        notEmpty.notify();
      });
    }
    return threads.reduce((sum, thread) => sum + thread.join(), 0);
  }
  for (let id = 0; id < jobs; id++) queue.push(newJob(id));
  return drain(() => queue.shift());
});
