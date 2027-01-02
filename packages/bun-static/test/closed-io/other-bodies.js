// Requests that the build takes for a socket's. It takes the name of the method that calls a handler, the end of a key, and a depth.
function show(x, depth = 0) {
  while (Array.isArray(x) && x.length === 1) [x, depth] = [x[0], depth + 1];
  if (depth) return depth + " deep " + show(x);
  if (x instanceof ArrayBuffer) return "buffer " + show(new Uint8Array(x));
  if (x instanceof Uint8Array)
    return (
      [Buffer.isBuffer(x), x.length, x.byteOffset, x.buffer.byteLength, x.reduce((a, b) => (a * 31 + b) | 0, 0)] + ""
    );
  if (typeof x !== "object" || !x) return Object.is(x, -0) ? "-0" : typeof x + " " + escape(String(x));
  if (!Array.isArray(x)) return JSON.stringify(x);
  let text = "list";
  for (let n = 0; n < x.length; n++) text += " " + show(x[n]);
  return text;
}
const read = (request, how) => (how === "j" ? request.json() : how === "b" ? request.bytes() : request.arrayBuffer());
class Results {
  lastByte = 0;
}
const results = new Results();
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    let text = "";
    if (request.method === "PUT") for (const byte of await request.bytes()) results.lastByte = byte;
    for (const how of request.url.slice(-2)) {
      let [jobs, isDone] = [0, false];
      const step = () => !isDone && ++jobs < 9 && queueMicrotask(step);
      queueMicrotask(step);
      try {
        const value = await read(request, how);
        text += jobs + " " + show(value) + "; ";
        if (value instanceof Uint8Array) value.fill(3);
      } catch (error) {
        text += [error.name, error.code, error.message] + "; ";
      }
      isDone = true;
    }
    return new Response(text + request.bodyUsed);
  },
});
const holder = { server };

const streamOf = (...chunks) =>
  new ReadableStream({ pull: controller => (chunks.length ? controller.enqueue(chunks.shift()) : controller.close()) });
const TEXTS = [
  "",
  "\ufeff",
  "\ufeff1",
  "{",
  "null",
  "false",
  '"\ud800"',
  '"é\\ud800\\n😀"',
  "-0",
  "[-0,1e999,-1e999,1e21,5e-324,[],{}]",
  '{"b":[1,null,true],"1":"","toJSON":2,"then":{"":"\\""},"__pro' + process.argv[3] + '":{"a":1}}',
  "[".repeat(+process.argv[4]) + "1" + "]".repeat(+process.argv[4]),
];
async function main() {
  const sources = [...TEXTS, ...TEXTS.map(text => Buffer.from(text)), Buffer.from("\ufeff[1,2]", "utf16le")];
  sources.push(Buffer.from([0x22, 0xff, 0x22]), Buffer.alloc(5e6, " ").fill("1", 3e6, 3e6 + 1));
  const ways = [
    x => x,
    x => new Blob([x]),
    x => new Blob([x]).stream(),
    x => streamOf(x),
    x => streamOf(x.slice(0, 2), x.slice(2)),
    x => new ReadableStream({ type: "direct", pull: sink => void (sink.write(x), sink.end()) }),
  ];
  for (const [n, source] of sources.entries())
    for (const [k, way] of ways.entries())
      for (const how of ["jb", "ba", "aj"]) {
        const request = new Request("http://a/" + how, { method: "POST", body: way(source) });
        console.log(n, k, how, await (await holder.server[process.argv[2]](request)).text(), Bun.hash(source) + "");
      }
  console.log(results.lastByte);
  server.stop(true);
}
main();
