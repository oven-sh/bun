// A Transfer-Encoding value whose valueOf() and toString() differ: the body is framed by the text in the head.
const http = require("node:http");
const { Duplex } = require("node:stream");

let wire = "";
const socket = new Duplex({
  read() {},
  write(chunk, encoding, callback) {
    wire += chunk.toString("latin1");
    callback();
  },
});
const request = http.request({ method: "POST", createConnection: () => socket });
request.setHeader("transfer-encoding", { valueOf: () => "chunked", toString: () => "identity" });
request.end("ok", () => {
  console.log(JSON.stringify(wire));
  if (!wire.endsWith("\r\n\r\n2\r\nok\r\n0\r\n\r\n")) throw new Error("the body is not chunked");
});

// A response with no socket of the server goes by the same text when it decides whether the connection can be kept.
for (const [sent, other] of [
  ["chunked", "identity"],
  ["identity", "chunked"],
]) {
  const response = new http.ServerResponse({ method: "GET", httpVersionMajor: 1, httpVersionMinor: 1, headers: {} });
  response.setHeader("Transfer-Encoding", [{ valueOf: () => sent, toString: () => other }]);
  response.writeHead(200);
  console.log(sent, response.chunkedEncoding, response.shouldKeepAlive);
}
