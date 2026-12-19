/// <reference types="bun-types/threads" />
import { cores, makeCache, serve, work } from "./app";

const lock = new Lock();
const notEmpty = new Condition();
const jobs: { seed: number; resolve(result: number): void }[] = [];
let poolSize = 0;

function takeJobs() {
  const job = lock.hold(() => {
    while (!jobs.length) notEmpty.wait(lock);
    return jobs.shift()!;
  });
  job.resolve(work(job.seed));
  // The reactions of the promise are microtasks of this thread.
  setImmediate(takeJobs);
}

function submit(seed: number) {
  return new Promise<number>(resolve =>
    lock.hold(() => {
      for (; poolSize < cores; poolSize++) new Thread(takeJobs);
      jobs.push({ seed, resolve });
      notEmpty.notify();
    }),
  );
}

const cache = makeCache();
const start = () => serve(cache, seed => new Thread(work, seed).asyncJoin(), submit);
for (let i = 1; i < cores; i++) new Thread(start);
start();
