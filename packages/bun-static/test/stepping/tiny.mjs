import { connect } from "node:net";

// Prints how many chunks the stream of each request has had, and whether the bytes were right.
let expected;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const chunks = [];
    try {
      for await (const chunk of request.body) chunks.push(chunk);
    } catch {}
    return new Response(chunks.length + "," + (Buffer.concat(chunks).toString() === expected));
  },
});
function send(count, lengthAt, last = "", every = 1001) {
  const texts = Array.from({ length: count }, (_, n) => ("\r\n0\r\n" + n).repeat(9).slice(-lengthAt(n)));
  const sizeOf = (text, n) => (n % every ? "" : "0") + text.length.toString(16) + (n % 1003 ? "" : ";a=b");
  const body = texts.map((text, n) => `${sizeOf(text, n)}\r\n${text}\r\n`).join("");
  expected = texts.join("");
  const socket = connect(server.port, "127.0.0.1");
  socket.write(`POST / HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: chunked\r\n\r\n${body}${last}0\r\n\r\n`);
  return new Promise(resolve =>
    socket.once("data", reply => {
      socket.destroy();
      resolve(String(reply).split("\r\n\r\n")[1] || String(reply).split(" ")[1]);
    }),
  );
}
console.log(await send(4000, () => 1));
console.log(await send(1e6, () => 1));
console.log(await send(1e6, () => 1, "", 1));
console.log(await send(2e5, n => 1 + (n % 35)));
for (const last of ["1\r\nab\r\n", "1\na\r\n", "g\r\n"]) console.log(await send(5000, () => 1, last));
server.stop(true);
