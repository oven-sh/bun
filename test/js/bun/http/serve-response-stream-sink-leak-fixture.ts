// Exercises sink teardown for a direct ReadableStream whose pull() writes
// synchronously and returns a non-promise without ending the sink. The server
// keeps the response open until controller.end(); each request allocates a
// heap HTTPServerWritable/JSSink plus the promise plumbing used to wait for
// the close, and all of it must be released when end() completes the
// response; otherwise each request leaks the struct plus its buffer.
let controller: any;
let pulled: { promise: Promise<void>; resolve: () => void };

const server = Bun.serve({
  port: 0,
  fetch() {
    const stream = new ReadableStream({
      type: "direct",
      pull(c: any) {
        // Less than highWaterMark so it buffers instead of sending. pull()
        // returns undefined (not a promise), so the request waits for end().
        c.write("x");
        controller = c;
        pulled.resolve();
      },
    } as any);
    return new Response(stream);
  },
});

const url = server.url.href;
let ok = 0;

async function once() {
  pulled = Promise.withResolvers();
  const resPromise = fetch(url);
  await pulled.promise;
  controller.end();
  const res = await resPromise;
  if ((await res.text()) === "x") ok++;
}

// Run N requests and exit, so LeakSanitizer reports the unfreed sinks.
const iterations = Number(process.env.SINK_LEAK_ITERATIONS);
for (let i = 0; i < iterations; i++) await once();
server.stop(true);
Bun.gc(true);
await Bun.sleep(0);
Bun.gc(true);
process.stdout.write(JSON.stringify({ ok, iterations }));
process.exit(0);
