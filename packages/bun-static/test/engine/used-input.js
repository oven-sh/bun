const uses = {
  fresh() {},
  locked: stream => stream.getReader(),
  released: stream => stream.getReader().releaseLock(),
  async read(stream) {
    const reader = stream.getReader();
    await reader.read();
    reader.releaseLock();
  },
  sent: stdin => Bun.spawn(["cat"], { stdin }).exited,
};
for (const [name, use] of Object.entries(uses))
  for (const optionsOf of [stdin => ({ stdin }), stdin => ({ stdio: [stdin, "pipe", "ignore"] })]) {
    const stream = new ReadableStream({ start: c => (c.enqueue("head "), c.enqueue("tail"), c.close()) });
    await use(stream);
    try {
      console.log(name, await Bun.spawn(["cat"], optionsOf(stream)).stdout.text());
    } catch (error) {
      console.log(name, error.name, error.code, error.message);
    }
  }
for (const stdin of [undefined, null, "ignore", Bun.file("/dev/null")])
  console.log(await Bun.spawn(["true"], { stdin, ipc() {} }).exited);
