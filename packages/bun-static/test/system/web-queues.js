// The engine only gets the head of a long queue.
import { log, needEngine } from "./common.js";

needEngine();
const inEngine = (code, x) => new Function("x", `/* bun:jsc */ return ${code}`)(x);
const turn = () => new Promise(setImmediate);
const textOf = chunks => Buffer.concat(chunks).toString();
const consumers = [
  stream => Array.fromAsync(stream).then(textOf),
  stream => new Response(stream).text(),
  stream => new Response(stream).clone().text(),
  stream => inEngine("Array.fromAsync(x)", stream).then(textOf),
  stream => inEngine("new Response(x).text()", stream),
  stream => inEngine("Bun.spawn(['cat'], { stdin: x }).stdout.text()", stream),
];
for (const type of [undefined, "bytes"])
  for (const highWaterMark of [0, 1, 1e4])
    for (const consume of consumers) {
      let [count, controller] = [0];
      const add = length => Array.from({ length }, () => controller.enqueue(Buffer.from(`${count++},`)));
      const start = given => void (controller = given);
      const stream = new ReadableStream({ type, start }, { highWaterMark, size: type ? undefined : x => x.length });
      const notes = [];
      (add(600), inEngine("x", stream), add(10), await turn());
      for (const getReader of [() => stream.getReader(), () => inEngine("x.getReader()", stream)]) {
        const reader = getReader();
        // A body cannot have been read before.
        for (let n = 0; n < 280 && [consumers[0], consumers[3]].includes(consume); n++) await reader.read();
        (notes.push(controller.desiredSize), reader.releaseLock(), add(300), notes.push(controller.desiredSize));
      }
      controller.close();
      notes.push(controller.desiredSize);
      const text = await consume(stream);
      log(type, ...notes, text.length, Bun.hash.crc32(text), controller.desiredSize);
    }

// A reader in the engine waits for the end of a download, and nothing else has that.
const start = controller => controller.enqueue("a");
using server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(new ReadableStream({ start })) });
const aborter = new AbortController();
const end = fetch(server.url, { signal: aborter.signal }).then(({ body }) => [
  inEngine("(x = x.getReader()).read().then(() => x.closed)", body),
]);
const [closed] = await end;
for (let n = 0; n < 5; n++) (await Bun.sleep(20), Bun.gc(true));
aborter.abort("aborted");
log(await closed.catch(String));
