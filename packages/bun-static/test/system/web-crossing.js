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
