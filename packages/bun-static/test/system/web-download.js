// Bun.write leaves a file alone if the response has failed already.

import fs from "node:fs";
import net from "node:net";

const REPLIES = {
  short: ["Content-Length: 100", "part"],
  unfinished: ["Transfer-Encoding: chunked", "4\r\npart\r\n"],
  malformed: ["Transfer-Encoding: chunked", "4\r\npart\r\nzz\r\n"],
  aborted: ["Content-Length: 4", "part"],
  whole: ["Content-Length: 4", "part"],
};
const WRITES = {
  response: response => Bun.write("file", response),
  stream: response => Bun.write("file", response.body),
  wrapped: response => Bun.file("file").write(new Response(response.body)),
  clone: response => Bun.write("file", response.clone()),
};

async function main() {
  let socket, field;
  const server = net.createServer(it => {
    (socket = it).on("error", () => {});
    it.once("data", () => it.write(`HTTP/1.1 200 OK\r\nConnection: close\r\n${field}\r\n\r\n`));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const get = (given, signal) => ((field = given), fetch(`http://127.0.0.1:${server.address().port}`, { signal }));
  for (const [kind, [framing, content]] of Object.entries(REPLIES))
    for (const [name, write] of Object.entries(WRITES)) {
      fs.writeFileSync("file", "old");
      const aborter = new AbortController();
      const response = await get(framing, aborter.signal);
      await new Promise(resolve => socket.end(content).on("close", resolve));
      // The client hears of the end before it gets this response.
      await get("Content-Length: 0");
      if (kind === "aborted") aborter.abort();
      console.log(kind, name, await write(response).catch(error => error.code), fs.readFileSync("file", "utf8"));
    }
  server.close();
}
main();
