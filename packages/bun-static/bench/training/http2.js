// Calls over node:http2, with bodies and trailers as gRPC has them, and through the API of requests and responses.

import { once } from "node:events";
import http2 from "node:http2";

function call(client, path, body) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    client
      .request({
        ":method": "POST",
        ":path": path,
        "content-type": "application/json",
        "te": "trailers",
        "x-trace": path,
      })
      .on("response", headers => headers[":status"] === 200 || reject(new Error(path)))
      .on("data", chunk => chunks.push(chunk))
      .on("trailers", trailers => trailers.outcome === "0" || reject(new Error(path)))
      .on("error", reject)
      .on("close", () => resolve(Buffer.concat(chunks)))
      .end(body);
  });
}
async function exercise(server) {
  await once(server.listen(0, "127.0.0.1"), "listening");
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  for (let n = 0; n < 800; n++)
    await Promise.all(["{}", Buffer.alloc(n), Buffer.alloc(n % 20 ? 1 : 1e5)].map(x => call(client, `/call/${n}`, x)));
  (client.close(), server.close());
}
async function main() {
  const plain = http2.createServer().on("stream", stream => {
    stream.respond({ ":status": 200, "content-type": "application/json" }, { waitForTrailers: true });
    stream.on("wantTrailers", () => stream.sendTrailers({ outcome: "0" })).pipe(stream);
  });
  await exercise(plain);
  const answer = (request, response) =>
    request.resume().on("end", () => {
      response.setHeader("content-type", request.headers["content-type"]);
      response.end(JSON.stringify([request.method, request.url]));
    });
  await exercise(http2.createServer(answer));
}
await main();
