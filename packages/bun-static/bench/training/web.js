// Headers, bodies, forms, streams, clones and ports.

const encoder = new TextEncoder();
const record = n => ({ id: n, name: `item ${n}`, tags: ["a", "é"], price: n / 4, owner: { id: n % 7 } });
const fields = n => ({
  "Content-Type": "application/json",
  "Accept": "*/*",
  "x-request-id": `${n}`,
  "Authorization": "Bearer a",
});
function lines(count) {
  return new ReadableStream({ pull: c => (count-- ? c.enqueue(encoder.encode(`data: ${count}\n\n`)) : c.close()) });
}

const work = {
  headers(n) {
    const headers = new Headers(n % 2 ? fields(n) : Object.entries(fields(n)));
    (headers.set("Cache-Control", "no-cache"), headers.append("set-cookie", `n=${n}`), headers.delete("accept"));
    return headers.has("etag") || headers.get("content-type");
  },
  iteration(n) {
    const headers = new Headers(new Headers(fields(n)));
    headers.forEach(() => n++);
    return Object.fromEntries(headers);
  },
  text: n =>
    new Response(`text ${n}`, n % 2 ? undefined : { status: 201, headers: { "content-type": "text/html" } }).text(),
  json: n => Response.json(record(n)).json(),
  request(n) {
    const request = new Request(`http://localhost/items/${n}?a=b`, {
      method: "POST",
      headers: fields(n),
      body: JSON.stringify(record(n)),
    });
    return n % 4 ? request.json() : new Request(request.clone(), { method: "PUT" }).arrayBuffer();
  },
  blob: n => new Blob([`${n}`, encoder.encode("bytes")], { type: "text/plain" }).slice(1).text(),
  async form(n) {
    const form = new FormData();
    (form.append("name", `item ${n}`), form.append("file", new File(["content"], "a.txt")));
    return [...(await new Response(n % 2 ? form : new URLSearchParams({ a: "b c", n })).formData())];
  },
  async reader() {
    for (const reader = lines(10).getReader(); !(await reader.read()).done;);
  },
  async iterator(n) {
    for await (const chunk of lines(10)) n += chunk.length;
  },
  consumer: () => new Response(lines(10)).text(),
  body: n => new Response(`text ${n}`).body.getReader().read(),
  tee: () =>
    Promise.all(
      lines(10)
        .tee()
        .map(branch => branch.bytes()),
    ),
  pipe: () =>
    lines(10)
      .pipeThrough(new TextDecoderStream())
      .pipeThrough(new TransformStream({ transform: (text, c) => c.enqueue(text.trim()) }))
      .pipeTo(new WritableStream({ write() {} })),
  bytes(_, count = 10) {
    return new ReadableStream({
      type: "bytes",
      pull: c => (count-- ? c.enqueue(new Uint8Array(512)) : c.close()),
    }).bytes();
  },
  generator: n =>
    new Response(async function* () {
      for (let k = 0; k < 10; k++) yield `${n + k}`;
    }).text(),
  clone: n => structuredClone(n % 4 ? record(n) : new Map([[new Date(n), [record(n)]]])),
  message: n => new Promise(resolve => ((port2.onmessage = resolve), port1.postMessage(n % 2 ? null : record(n)))),
};
const { port1, port2 } = new MessageChannel();
for (const f of Object.values(work)) for (let n = 0; n < 1000; n++) await f(n);
port1.close();
