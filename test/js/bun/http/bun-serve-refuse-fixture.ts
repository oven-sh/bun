// A preload. Prints the port of each `Bun.serve()` call to stderr, where the error of the last call
// follows it. The first call is the real one. Each later call is refused as a port in use, so a
// test needs only one port that is really in use. `REFUSE_FIRST=1` refuses the first call too.
const serve = Bun.serve;
let calls = 0;
Bun.serve = function (options: any) {
  console.error(`Bun.serve port: ${options.port}`);
  if (calls++ === 0 && !process.env.REFUSE_FIRST) return serve.call(Bun, options);
  throw Object.assign(new Error(`The fixture refused port ${options.port}.`), {
    code: "EADDRINUSE",
    port: options.port,
  });
} as typeof Bun.serve;
