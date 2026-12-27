// Prints the megabytes that a handler keeps of buffers that it has dropped.
// Half of each number looks like an address. The frames of the server then lie on top of them.
const litter = (number = 2 ** 52 + 2 ** 32 - 2 ** 20) =>
  number < 2 ** 52 + 2 ** 30 ? 0 : Math.min(litter(number - 2 ** 24), number);
const fill = () => Array.from({ length: 50 }, () => new Uint8Array(12e6).fill(1)).length;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch() {
    const before = process.memoryUsage.rss();
    fill();
    Bun.gc(true);
    return Response.json((process.memoryUsage.rss() - before) >> 20);
  },
});
console.log(`${server.port}`);
const turn = () => (litter(), setImmediate(turn));
turn();
