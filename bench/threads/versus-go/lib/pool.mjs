import { cores } from "./harness.mjs";

export const sharedInts = length => new Int32Array(new SharedArrayBuffer(4 * length));

/** In a Worker: sends a result to the pool's `onEmit` without ending the job. */
export const emit = (value, transfer) => postMessage({ emitted: value }, transfer);

class Pool {
  members = [];
  queue = [];
  onEmit = null;

  add() {
    const member = { worker: new Worker(new URL(WORKER, import.meta.url)), waiting: [] };
    this.members.push(member);
    member.worker.onerror = event => {
      throw new Error(event.message);
    };
    member.worker.onmessage = ({ data }) => {
      if (data?.emitted) return this.onEmit(data.emitted);
      member.waiting.shift()(data);
      if (this.queue.length) this.post(member, ...this.queue.shift());
    };
    return new Promise(resolve => member.waiting.push(resolve));
  }

  post(member, job, resolve) {
    member.waiting.push(resolve);
    member.worker.postMessage(job);
  }

  /** A Worker gets up to `depth` jobs at a time. With more than one, it does not wait for this thread between them. */
  run(job, depth = 1) {
    return new Promise(resolve => {
      const member = this.members.reduce((a, b) => (b.waiting.length < a.waiting.length ? b : a));
      if (member.waiting.length < depth) this.post(member, job, resolve);
      else this.queue.push([job, resolve]);
    });
  }

  /** Gives the job to every Worker. */
  each(job) {
    return this.members.map(member => new Promise(resolve => this.post(member, job, resolve)));
  }
}

/** Runs the program up to this call in one Worker for each core. There it never returns, and `handle` gets the jobs. */
export async function startPool(handle, count = cores) {
  if (Bun.isMainThread) {
    const pool = new Pool();
    await Promise.all(Array.from({ length: count }, () => pool.add()));
    return pool;
  }
  self.onmessage = ({ data }) => {
    const result = handle(data);
    if (result instanceof Promise) result.then(value => postMessage(value));
    else postMessage(result);
  };
  Bun.gc(true);
  postMessage(null);
  return new Promise(() => {});
}
