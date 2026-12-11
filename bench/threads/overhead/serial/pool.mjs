export class Pool {
  async run(fn, ...args) {
    const job = { fn, args };
    await 0;
    return job.fn(...job.args);
  }
  close() {}
}
