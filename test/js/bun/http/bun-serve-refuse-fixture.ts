// A preload. Prints the port of each `Bun.serve()` call to stderr, where the error of the last call
// follows it. The first call is the real one. Each later call is refused as a port in use, so a
// test needs only one port that is really in use.
// `REFUSE_FIRST` and `REFUSE_NEXT` change that: an error code to refuse with, or "none" for the
// real `Bun.serve()`.
const serve = Bun.serve;
const first = process.env.REFUSE_FIRST ?? "none";
const next = process.env.REFUSE_NEXT ?? "EADDRINUSE";
let calls = 0;
Bun.serve = function (options: any) {
  console.error(`Bun.serve port: ${options.port}`);
  const code = calls++ === 0 ? first : next;
  if (code === "none") return serve.call(Bun, options);
  throw Object.assign(new Error(`The fixture refused port ${options.port} with ${code}.`), {
    code,
    port: options.port,
  });
} as typeof Bun.serve;
