// Streaming out of threads: SSE from a producer thread, SSR-style streamed bodies, fan-out downloads.
import { Readable } from "node:stream";
import fs from "node:fs";
import { Channel, eq, range, rounds } from "./lib/shared.ts";

const want = range(50)
  .map(i => `data: ${i}\n\n`)
  .join("");
const produce = () => {
  const ch = new Channel<string>(4);
  new Thread(() => {
    for (const i of range(50)) ch.sendSync(`data: ${i}\n\n`);
    ch.closeSync();
  });
  return ch;
};
const handlers: Record<string, () => any> = {
  gen: () => new Response(produce() as any),
  pull: () => {
    const ch = produce();
    return new Response(
      new ReadableStream({
        async pull(c) {
          const v = await ch.recv();
          v ? c.enqueue(v) : c.close();
        },
      }),
    );
  },
  direct: () =>
    new Response(
      new ReadableStream({
        type: "direct",
        async pull(c: any) {
          for await (const v of produce()) {
            c.write(v);
            await c.flush();
          }
          c.close();
        },
      } as any),
    ),
  node: () => new Response(Readable.from(produce()) as any),
  transform: () =>
    new Response(
      new ReadableStream({
        start(c) {
          range(50).forEach(i => c.enqueue(i));
          c.close();
        },
      })
        .pipeThrough(
          new TransformStream({
            async transform(i, c) {
              c.enqueue(await new Thread(() => `data: ${i}\n\n`).asyncJoin());
            },
          }),
        )
        .pipeThrough(new TextEncoderStream()),
    ),
  hop: () =>
    new Response(
      (async function* () {
        for (const i of range(50)) yield await new Promise<string>(r => new Thread(() => r(`data: ${i}\n\n`)));
      })() as any,
    ),
  hopnode: () =>
    new Response(
      Readable.from(
        (async function* () {
          for (const i of range(50)) yield await new Promise<string>(r => new Thread(() => r(`data: ${i}\n\n`)));
        })(),
      ) as any,
    ),
};
using server = Bun.serve({ port: 0, hostname: "127.0.0.1", routes: { "/:k": r => handlers[r.params.k]() } });
for await (const r of rounds())
  await Promise.all(
    Object.keys(handlers).map(async k => {
      eq(await new Thread(async () => (await fetch(server.url + k)).text()).asyncJoin(), want, k);
      const res = await fetch(server.url + k);
      eq(await new Thread(() => res.text()).asyncJoin(), want, k);
      const local = await new Thread(handlers[k]).asyncJoin();
      eq(await local.text(), want, "local " + k);
    }),
  );
