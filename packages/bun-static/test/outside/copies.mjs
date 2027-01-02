// Prints its port, and at the end how many copies of a body were in memory at once.
const [how, size] = [process.argv[2], +process.argv[3]];
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  maxRequestBodySize: size,
  fetch: async request => new Response(how === "text" ? `${(await request.text()).length}` : Buffer.alloc(size, 1)),
});
console.log(server.port);
process.stdin.resume().on("end", () => {
  const peak = /VmHWM:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status", "utf8"))[1];
  console.log(Math.round((1024 * peak) / size));
  server.stop(true);
});
