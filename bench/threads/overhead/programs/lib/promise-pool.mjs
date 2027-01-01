export class Pool {
  lock = new Lock();
  more = new Condition();
  jobs = [];
  closed = false;
  constructor(size) {
    this.threads = Array.from({ length: size }, () => new Thread(() => this.work()));
  }
  async work() {
    for (;;) {
      const release = await this.lock.asyncHold();
      while (!this.jobs.length && !this.closed) await this.more.asyncWait(this.lock);
      const job = this.jobs.shift();
      release();
      if (!job) return;
      try {
        job.resolve(job.fn(...job.args));
      } catch (error) {
        job.reject(error);
      }
    }
  }
  run(fn, ...args) {
    return new Promise((resolve, reject) => {
      this.lock.asyncHold(() => {
        this.jobs.push({ fn, args, resolve, reject });
        this.more.notify();
      });
    });
  }
  close() {
    this.lock.asyncHold(() => {
      this.closed = true;
      this.more.notifyAll();
    });
  }
}
