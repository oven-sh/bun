// fetch sends a large file to a server that is slow, redirects, or sees it shrink.

import fs from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";

async function main() {
  const directory = fs.mkdtempSync(tmpdir() + "/upload-");
  const [path, aborter] = [directory + "/file", new AbortController()];
  fs.writeFileSync(
    path,
    new Uint32Array(8e6).map((_, n) => n),
  );
  const server = http.createServer(async (request, response) => {
    await Bun.sleep(30);
    if (request.url === "/abort") return aborter.abort();
    if (request.url === "/shrink") fs.truncateSync(path, 2e7);
    let [hash, size] = [0, 0];
    request.on("error", () => {});
    request.on("data", bytes => ([hash, size] = [Bun.hash.crc32(bytes, hash), size + bytes.length]));
    request.on("end", () =>
      response.writeHead(request.url === "/moved" ? 307 : 200, { location: "/" }).end(`${size} ${hash}`),
    );
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const send = (route, body, signal) =>
    fetch(`http://127.0.0.1:${server.address().port}${route}`, { method: "POST", body, signal })
      .then(response => response.text())
      .then(console.log, error => console.log(error.name, error.code));
  await send("/", Bun.file(path));
  await send("/moved", Bun.file(path).slice(12345, 2e7));
  await send("/abort", Bun.file(path), aborter.signal);
  await send("/shrink", Bun.file(path));
  fs.rmSync(directory, { recursive: true });
  process.exit();
}
main();
