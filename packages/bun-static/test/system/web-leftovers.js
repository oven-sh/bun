// Streams that lose their other side.
import { once } from "node:events";
import net from "node:net";
import { addAbortSignal, Readable, Writable } from "node:stream";
import { checkpoint, log } from "./common.js";

{
  const [{ readable, writable }, controller] = [new DecompressionStream("gzip"), new AbortController()];
  addAbortSignal(controller.signal, readable);
  const asked = Promise.withResolvers();
  const fetch = () => (setImmediate(asked.resolve), new Response(readable));
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
  const client = net.connect(server.port, "127.0.0.1").on("error", () => {});
  client.write("GET / HTTP/1.1\r\nHost: a\r\n\r\n");
  await asked.promise;
  const [writer, chunk] = [writable.getWriter(), Bun.gzipSync(new Uint8Array(2 ** 26))];
  const writes = Promise.allSettled([writer.write(chunk), writer.write(chunk), writer.close()]);
  await new Promise(setImmediate);
  controller.abort();
  server.stop(true);
  log((await writes).map(({ status }) => status));
  client.destroy();
}
checkpoint();

for (const options of [{ highWaterMark: -1 }, { signal: AbortSignal.abort() }]) {
  const child = Bun.spawn(["yes"], { stderr: "ignore" });
  try {
    Readable.fromWeb(child.stdout, options).on("error", () => {});
  } catch (error) {
    log(error.code);
  }
  log(child.stdout.locked, (await child.exited) > 0);
}
for (const path of ["missing", "."]) {
  const stream = Bun.file(path).stream();
  const [error] = await once(Readable.fromWeb(stream).resume(), "error");
  log(error.code, stream.locked);
}
for (const blobOf of [stream => stream.blob(), stream => new Response(stream).blob()]) {
  // In Bun, the type depends on whether the output is complete by then.
  const child = Bun.spawn(["cat"], { stdin: "pipe" });
  const blob = blobOf(child.stdout);
  (child.stdin.write("a"), child.stdin.end());
  log((await blob).type);
}
{
  const response = new Response(Bun.spawn(["echo", "a"]).stdout, { headers: { "content-type": "text/html" } });
  log(await response.clone().text(), (await response.blob()).type);
}
{
  const [own, other] = [0, 1].map(() => new Writable({ write: (chunk, encoding, done) => done() }));
  Object.defineProperty(process, "stderr", { get: () => own, configurable: true });
  for (const target of [own, other]) Readable.from(["a"]).pipe(target);
  await once(other, "finish");
  log(own.writableEnded);
  const claimant = Object.assign(new Writable({ write: (chunk, encoding, done) => done() }), { _isStdio: true });
  await once(Readable.from(["a"]).pipe(claimant), "finish");
  process.stdout.end = () => log("ended");
  Readable.from(["piped\n"]).pipe(process.stdout);
}
