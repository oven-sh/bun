import { expect, test } from "bun:test";
import { once } from "node:events";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { Duplex } from "node:stream";

const strings = [
  { text: "YWJj\nZGVm\n\n\n\n\n", encoding: "base64", bytes: "abcdef" },
  { text: "YWJj\r\nZGVm\r\n\r\n", encoding: "BASE64", bytes: "abcdef" },
  { text: "YWJj ZGVm    ", encoding: "base64url", bytes: "abcdef" },
  { text: "616263zz6465", encoding: "hex", bytes: "abc" },
  { text: "\n", encoding: "base64", bytes: "" },
  { text: "zz", encoding: "hex", bytes: "" },
] as { text: string; encoding: BufferEncoding; bytes: string }[];

const chunked = (...chunks: string[]) =>
  chunks.map(chunk => (chunk ? chunk.length.toString(16) + "\r\n" + chunk + "\r\n" : "")).join("") + "0\r\n\r\n";

function split(message: string) {
  const end = message.indexOf("\r\n\r\n");
  return { length: message.slice(0, end).match(/^content-length: (.*)$/im)?.[1], body: message.slice(end + 4) };
}

async function sentByRequest(send: (request: http.ClientRequest) => void) {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const server = net.createServer(socket => {
    let text = "";
    socket.setEncoding("latin1");
    socket.on("data", data => (text += data));
    socket.on("end", () => (socket.end(), resolve(text)));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as AddressInfo;
  const request = http.request({ host: "127.0.0.1", port, method: "POST", agent: false });
  request.on("error", reject);
  request.on("finish", () => {
    // The server hangs up without a response.
    request.off("error", reject).on("error", () => {});
    request.socket!.end();
  });
  send(request);
  try {
    return split(await promise);
  } finally {
    server.close();
  }
}

async function sentByResponse(send: (response: http.ServerResponse) => void) {
  const { promise, resolve } = Promise.withResolvers<void>();
  let text = "";
  const connection = new Duplex({
    read() {},
    write(data, _, callback) {
      text += data.toString("latin1");
      callback();
    },
  });
  const server = http.createServer((_, response) => send(response.on("finish", resolve)));
  server.emit("connection", connection);
  connection.push("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
  await promise;
  connection.destroy();
  return split(text);
}

const senders = [
  ["a request", sentByRequest],
  ["a response on a Duplex", sentByResponse],
] as const;

for (const [what, sent] of senders) {
  for (const corked of [false, true]) {
    test.each(strings)(what + ": write() of $encoding %#" + (corked ? ", corked" : ""), async string => {
      const { body } = await sent((message: http.OutgoingMessage) => {
        message.write("first");
        if (corked) message.cork();
        message.write(string.text, string.encoding);
        message.write("last");
        message.end();
      });
      const expected = corked ? chunked("first", string.bytes + "last") : chunked("first", string.bytes, "last");
      // As in Node, a message that has its socket sends the writes of one tick as one chunk.
      expect(body).toBe(sent === sentByResponse ? chunked("first" + string.bytes + "last") : expected);
    });
  }

  test.each(strings)(what + ": end() of $encoding %#", async ({ text, encoding, bytes }) => {
    expect(await sent((message: http.OutgoingMessage) => message.end(text, encoding))).toEqual({
      length: String(bytes.length),
      body: bytes,
    });
  });
}
