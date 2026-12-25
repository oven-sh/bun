export class Pool {
  #lock = new Lock();
  #more = new Condition();
  #jobs = [];
  #closed = false;
  #threads = [];
  constructor(size) {
    for (let i = 0; i < size; i++) this.#threads.push(new Thread(() => this.#work()));
  }
  #work() {
    for (;;) {
      const job = this.#lock.hold(() => {
        while (!this.#jobs.length && !this.#closed) this.#more.wait(this.#lock);
        return this.#jobs.shift();
      });
      if (!job) return;
      try {
        job.value = job.fn(...job.args);
      } catch (error) {
        job.failed = true;
        job.value = error;
      }
      Atomics.store(job, "done", 1);
      Atomics.notify(job, "done");
    }
  }
  async run(fn, ...args) {
    const job = { fn, args, value: undefined, failed: false, done: 0 };
    this.#lock.hold(() => {
      this.#jobs.push(job);
      this.#more.notify();
    });
    await Atomics.waitAsync(job, "done", 0).value;
    if (job.failed) throw job.value;
    return job.value;
  }
  close() {
    this.#lock.hold(() => {
      this.#closed = true;
      this.#more.notifyAll();
    });
    for (const t of this.#threads) t.join();
  }
}
