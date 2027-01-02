// What comes in great numbers must not pile up. Only a static program measures its heap.
import { head, open, serve, show } from "./common.js";

const measures = !!process.env.BUN_STATIC_STATS && !process.env.IS_ASAN && !process.env.ENGINE_AT;
const heapSize = () => (measures ? (Bun.gc(true), process.memoryUsage().heapUsed) : 0);
{
  await Bun.write("file", Buffer.alloc(3e5, "abc"));
  const stream = () => Bun.file("file").stream().pipeThrough(new TransformStream());
  const before = heapSize();
  async function cancelMany() {
    const streams = Array.from({ length: 100 }, stream);
    for (let n = 0; n < 20; n++) await 0;
    for (const stream of streams) stream.cancel();
    for (let n = 0; n < 20; n++) await 0;
    return heapSize() - before < 5e6 && streams.length > 0;
  }
  // A busy machine passes for a slow disk. For up to five seconds, reads then go to threads, which need their pieces.
  let areFreed = await cancelMany();
  for (let n = 0; n < 50 && !areFreed; n++) areFreed = await Bun.sleep(200).then(cancelMany);
  show("cancelled at once", areFreed, (await stream().bytes()).length);
  const reader = Bun.file("file").stream().getReader();
  const reading = reader.read();
  show("cancelled while reading", (await Promise.all([reading, (await 0, await 0, reader.cancel())])).length);
}
{
  const start = "--b\r\nContent-Disposition: form-data; name=";
  const kinds = [
    n => `"text${n}"\r\n\r\n${n}\r\n`,
    n => `"file"; filename="${n}.png"\r\n\r\n${n}\r\n`,
    n => `"file"; filename="${n}"\r\nContent-Type: a/${n % 3}\r\n\r\n--b--\r\n`,
    () => `"file"; filename=""\r\n\r\n\r\n`,
    () => `"empty"\r\n\r\n`,
  ];
  const headers = { "content-type": "multipart/form-data; boundary=b" };
  const parse = text => new Response(text, { headers }).formData();
  const entries = length => Array.from({ length }, (_, n) => start + kinds[n % kinds.length](n)).join("");
  for (const count of [2048, 2049, 10300]) {
    const [form, all] = [await parse(`before\r\n${entries(count)}--b--\r\n${entries(2)}`), []];
    for (const [name, x] of form) all.push(name, typeof x === "string" ? x : [x.name, x.type, await x.text()]);
    show("entries", all.length / 2, Bun.hash.crc32(JSON.stringify(all)));
  }
  show(await parse(`${entries(3000)}${start}--b--`).catch(error => error.message));
  const before = heapSize();
  const form = await parse(`${start}"a"; filename="b"\r\n\r\nc\r\n`.repeat(5e4) + "--b--");
  show("small entries", heapSize() - before < 1e7, form.length);
}
{
  // There is room for one of these documents at a time.
  const [bytes, ballast] = [Buffer.from(`[${"[{}],".repeat(measures ? 4e6 : 10)}0]`), []];
  try {
    while (measures && ballast.length < 220) ballast.push(new Uint8Array(1e7));
  } catch {}
  function fetch(request) {
    const reading = request.json();
    request.body.cancel().catch(() => {});
    return reading.then(list => new Response(`${5 * list.length - 2 === bytes.length}`));
  }
  using server = serve({ fetch, idleTimeout: 0 });
  const first = head("PUT /", `Content-Length: ${bytes.length}`, "Connection: close");
  const clients = Array.from({ length: 6 }, () => open(server, first));
  for (const { socket } of clients) socket.write(bytes);
  for (const { closed } of clients) show("document", (await closed).split("\n").at(-1), ballast.length >= 0);

  server.reload({ fetch: async request => new Response(`size ${(await request.text()).length}`) });
  const request = (...fields) => head("PUT /", "Content-Length: 2000000", ...fields) + "a".repeat(2e6);
  const text = await open(server, request().repeat(7) + request("Connection: close")).closed;
  show("pipelined", text.match(/size \d+/g), ballast.length >= 0);
}
