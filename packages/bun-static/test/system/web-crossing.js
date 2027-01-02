// A stream that the engine has seen delivers the same chunks, and has the same locks, as one that it has not.
import { log, needEngine } from "./common.js";

needEngine();
const cross = new Function("x", "/* bun:jsc */ return x");
const turn = () => new Promise(setImmediate);
const outcome = promise => promise.catch(error => `rejects ${error?.code ?? error}`);
const readAll = new Function(
  "stream",
  `/* bun:jsc */ return (async () => {
    const all = [];
    try {
      for await (const chunk of stream) all.push(Buffer.from(chunk).toString());
    } catch (error) {
      all.push("rejects " + error);
    }
    return all.join();
  })()`,
);

for (const type of [undefined, "bytes"])
  for (const end of ["error", "close"]) {
    let controller;
    const all = readAll(new ReadableStream({ type, start: c => void (controller = c) }));
    await turn();
    (controller.enqueue(new Uint8Array([97])), controller[end]("late"));
    log(type, end, await all);
  }
for (const highWaterMark of [0, 1, 3]) {
  let count = 0;
  async function pull(controller) {
    await turn();
    if (++count > 3) throw "pull";
    controller.enqueue(`${count}`);
  }
  log(highWaterMark, await readAll(new ReadableStream({ pull }, { highWaterMark })));
}

for (const body of ["text", new Blob(["blob"]), Buffer.from("bytes")]) {
  const response = new Response(body);
  cross(response.body);
  await response.clone().body.cancel();
  log(await response.text());
}
for (const crossed of [response => response, response => response.body]) {
  const response = new Response(ReadableStream.from(["a", "b"]));
  const reader = response.body.getReader();
  cross(crossed(response));
  log(response.body.locked, await reader.read(), response.bodyUsed, await outcome(response.text()));
  reader.releaseLock();
  log(response.body.locked, await readAll(response.body));
}

{
  const [gate, written] = [Promise.withResolvers(), []];
  const write = chunk => (written.push(chunk), gate.promise);
  const stream = new WritableStream({ write }, { highWaterMark: 10, size: chunk => chunk.length });
  let writer = stream.getWriter();
  (writer.write("ab"), writer.write("cde"), cross(stream), writer.releaseLock());
  writer = stream.getWriter();
  (writer.write("f"), log(writer.desiredSize), gate.resolve());
  log(await writer.close(), written);
}
{
  let controller;
  const writer = cross(new WritableStream({ start: c => void (controller = c) })).getWriter();
  controller.error("of the sink");
  log(writer.desiredSize, await outcome(writer.closed));
}

// The queue goes back and forth with the lock.
const readOne = new Function(
  "s",
  "/* bun:jsc */ const r = s.getReader(); return r.read().finally(() => r.releaseLock())",
);
for (const length of [5, 20]) {
  let controller;
  const stream = new ReadableStream({ start: c => void (controller = c) }, { highWaterMark: 100, size: n => n });
  for (let n = 0; n < length; n++) controller.enqueue(n);
  controller.close();
  for (let n = 0; n <= length; n += 2) {
    const [there, reader] = [await readOne(stream), stream.getReader()];
    log(there, await reader.read(), controller.desiredSize, reader.releaseLock());
  }
}

log([...cross(new Headers(["a", "cookie"].flatMap(name => ["b", "", ""].map(value => [name, value]))))]);
log(await new Function("x", "/* bun:jsc */ return x.text()")(new Response(Buffer.from("\ufeffa", "utf16le")).body));

const spawnThere = new Function("command, options", "/* bun:jsc */ return Bun.spawn(command, options)");
const failing = [
  { pull: async c => (await turn(), c.enqueue("a"), c.error("late")) },
  { start: c => (c.enqueue("a"), c.enqueue("b")), pull: () => Promise.reject("of a pull") },
];
process.on("unhandledRejection", () => {});
for (const spawn of [Bun.spawn, spawnThere])
  for (const source of failing) log(await spawn(["cat"], { stdin: new ReadableStream(source) }).stdout.text());

for (const prepare of [() => {}, response => response.body, response => outcome(response.clone().text())]) {
  const start = c => c.enqueue("<p>");
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(new ReadableStream({ start })),
  });
  const controller = new AbortController();
  const response = await fetch(server.url, { signal: controller.signal });
  (prepare(response), controller.abort("of the signal"), await turn());
  log(await outcome(Promise.try(() => new HTMLRewriter().transform(response).status)));
}
