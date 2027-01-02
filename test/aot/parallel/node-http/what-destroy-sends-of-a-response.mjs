// What the client receives, and what each write callback gets, when a response is destroyed behind its writes.
// node-http-transfer-encoding.test.ts has the expected lines, as `bun` and as `node`.
import { once } from "node:events";
import http from "node:http";
import net from "node:net";

const steps = {
  "413": res => res.writeHead(413),
  "length": res => res.setHeader("content-length", 9),
  "write()": res => res.write("<w>"),
  "write(noop)": res => res.write("<w>", () => {}),
  "write(cb)": (res, callback) => res.write("<w>", callback()),
  "write(destroy)": (res, callback) =>
    res.write(
      "<w>",
      callback(() => res.destroy()),
    ),
  "write('')": res => res.write(""),
  "write('',cb)": (res, callback) => res.write("", callback()),
  "_send('')": res => res._send(""),
  "flushHeaders()": res => res.flushHeaders(),
  "cork()": res => res.cork(),
  "uncork()": res => res.uncork(),
  "socket.cork()": res => res.socket.cork(),
  "socket.uncork()": res => res.socket.uncork(),
  "_headerSent": res => (res._headerSent = true),
  "socket.end(403)": res => res.socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"),
  "destroy()": res => res.destroy(),
  "destroy(err)": res => res.destroy(new Error("gone")),
  "destroy(false)": res => res.destroy(false),
  "destroy(0)": res => res.destroy(0),
  "req.destroy()": res => res.req.destroy(),
};

// "later" leaves the 'request' listener for the next turn of the event loop.
const sequences = [
  "1.1 413 write(cb) req.destroy()",
  "1.1 write(cb) write(cb) destroy(err)",
  "1.1 write(cb) destroy(false)",
  "1.1 write(cb) destroy(0)",

  "1.1 write('',cb) write(cb) destroy()",
  "1.1 write('') write(cb) destroy()",
  "1.1 write(cb) _send('') destroy()",
  "1.1 write(cb) flushHeaders() destroy()",
  "1.1 write(cb) uncork() destroy()",
  "1.1 uncork() write(cb) socket.uncork() destroy()",
  "1.1 length write(cb) socket.uncork() destroy()",
  "1.1 socket.cork() write(cb) socket.uncork() destroy()",
  "1.1 socket.cork() write() socket.uncork() write(cb) destroy()",

  "1.1 later flushHeaders() destroy()",
  "1.1 later flushHeaders() write(destroy)",
  "1.0 later flushHeaders() write(destroy)",
  "1.1 later write() cork() write() tick destroy()",
  "1.0 write() cork() uncork() destroy()",
  "1.0 later flushHeaders() destroy()",
  "1.0 later cork() flushHeaders() write(noop) destroy()",
  "1.0 later cork() flushHeaders() write(noop) req.destroy()",

  "1.1 _headerSent cork() uncork() socket.end(403)",
  "1.1 413 _headerSent flushHeaders() socket.end(403)",
];

for (const sequence of sequences) {
  const [version, ...names] = sequence.split(" ");
  const results = [];
  const callback = then => {
    const { promise, resolve } = Promise.withResolvers();
    results.push(promise);
    return err => {
      resolve(err ? (err.code ?? err.message) : "ok");
      then?.();
    };
  };
  const server = http.createServer(async (req, res) => {
    for (const name of names) {
      if (name === "later") await new Promise(setImmediate);
      else if (name === "tick") await new Promise(process.nextTick);
      else steps[name](res, callback);
    }
  });
  server.on("clientError", (err, socket) => socket.destroy());
  await once(server.listen(0, "127.0.0.1"), "listening");

  let received = "";
  const client = net.connect(server.address().port, "127.0.0.1");
  client.on("data", chunk => (received += chunk)).on("error", () => {});
  client.write(`GET / HTTP/${version}\r\nHost: x\r\n\r\n`);
  await new Promise(resolve => client.on("close", resolve));
  server.close();
  const parts = received.match(/(?<=HTTP\/1\.1 )\d+|<w>|\r\n0\r\n\r\n/g) ?? ["nothing"];
  console.log([sequence, "->", ...parts, ...(await Promise.all(results))].join(" "));
}
