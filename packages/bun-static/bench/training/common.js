// What programs usually ask of the system library. src/train.ts records each other file here in a run of its own, in an empty directory.
// None may start the engine. Arguments vary on purpose: a place that has only seen one shape or callee is compiled for that.

const WORDS = ["", "a", "some words", "d\xe9j\xe0 vu", "\u6587\u5b57", "line\n".repeat(40), "plain", "12345"];
export const pick = (list, n) => list[n % list.length];
export const text = n => pick(WORDS, n) + n;
export const chunk = n => (n % 3 ? text(n) : Buffer.from(text(n)));
export const record = n => (n % 2 ? { n, text: text(n) } : { list: [n], isOdd: false });
export const fields = n =>
  pick([{ "Content-Type": "text/html", ETag: "e" + n }, { "x-id": "" + n, accept: "*/*", cookie: "a=b" }, {}], n);
export const directory = process.cwd();
export const file = n => directory + "/" + (n % 7) + ".txt";
export const called = f =>
  new Promise((resolve, reject) => f((error, value) => (error ? reject(error) : resolve(value))));
export const event = (target, type) => new Promise(resolve => target.once(type, resolve));
export const nothing = () => {};
export async function drain(chunks) {
  for await (const _ of chunks);
}
export const source = (count, make = chunk) =>
  new ReadableStream({ pull: c => (count-- ? c.enqueue(make(count)) : c.close()) });
export const bytes = n => Buffer.from(text(n));

/** Ends the process afterwards. */
export async function repeat(count, step) {
  for (let n = 0; n < count; n++) await step(n);
  process.exit();
}

/** A server that needs nothing but sockets. Returns its port. */
export async function answerRequests() {
  let n = 0;
  function answer() {
    const body = JSON.stringify(record(++n));
    const [size, headers] = [Buffer.byteLength(body), { "Content-Type": "application/json", ...fields(n) }];
    const lines = Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`);
    const rest =
      n % 7
        ? `Content-Length: ${size}\r\n\r\n${body}`
        : `Transfer-Encoding: chunked\r\n\r\n${size.toString(16)}\r\n${body}\r\n0\r\n\r\n`;
    return `HTTP/1.1 ${n % 11 ? "200 OK" : "404 Not Found"}\r\n${lines.join("")}${rest}`;
  }
  const server = require("node:net").createServer(socket =>
    socket.on("error", nothing).on("data", data => data.includes(" HTTP/1.1\r\n") && socket.write(answer())),
  );
  await event(server.listen(0, "127.0.0.1"), "listening");
  return server.address().port;
}
