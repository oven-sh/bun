// Long texts as bodies: with pairs and lone surrogates, for slow readers, and twice after a redirect.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { log } from "./common.js";

const server = createServer(async (request, response) => {
  if (request.url === "/slow") await new Promise(resolve => setTimeout(resolve, 100));
  const hash = createHash("sha1");
  for await (const chunk of request) hash.update(chunk);
  if (+request.url.slice(1)) response.writeHead(+request.url.slice(1), { location: "/" });
  response.end(`${request.method} ${request.headers["content-length"]} ${hash.digest("hex")}`);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const post = async (body, path = "") =>
  (await fetch(`http://127.0.0.1:${server.address().port}/${path}`, { method: "POST", body })).text();

for (const seam of ["", "é", "\u3042", "\u{1f600}", "\ud800", "\udc00", "\ud800\ud800\udc00"])
  for (const length of [65534, 65535, 65536, 131071])
    for (const tail of ["", "and more"]) log(await post("a".repeat(length) + seam + tail));
const numbered = unit => Array.from({ length: 1e6 }, (_, n) => unit + n).join();
for (const path of ["slow", "307", "303"])
  log(await Promise.all(["a", "é", "\u{1f600}"].map(unit => post(numbered(unit), path))));
log(await post("\u3042".repeat(2e5)));
server.close();
