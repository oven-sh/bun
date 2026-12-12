export class Pool {
  run(fn, ...args) {
    return new Promise((resolve, reject) => {
      const job = { fn, args, resolve, reject };
      queueMicrotask(() => {
        try {
          job.resolve(job.fn(...job.args));
        } catch (error) {
          job.reject(error);
        }
      });
    });
  }
  close() {}
}
