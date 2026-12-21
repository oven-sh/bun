// fetch sends a large file to a server that is slow, redirects, answers early, or sees it change.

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
    if (request.url === "/early") return response.write(Buffer.alloc(2e6));
    if (request.url === "/remove") return (fs.rmSync(path), request.socket.resetAndDestroy());
    if (request.url === "/shrink" || request.url === "/replace") fs.truncateSync(path, fs.statSync(path).size - 6e6);
    if (request.url === "/replace") (fs.rmSync(path), fs.writeFileSync(path, Buffer.alloc(3e7)));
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
  await send("/replace", Bun.file(path));

  // Nothing keeps these responses, while the file is still being sent.
  const drop = () => fetch(`http://127.0.0.1:${server.address().port}/early`, { method: "POST", body: Bun.file(path) });
  for (let n = 0; n < 10; n++) await drop();
  const { ino } = fs.statSync(path);
  const isOfFile = fd => fs.statSync(`/proc/self/fd/${fd}`, { throwIfNoEntry: false })?.ino === ino;
  const leaks = () => fs.readdirSync("/proc/self/fd").filter(isOfFile).length > 5;
  for (let n = 0; n < 100 && leaks(); n++) (Bun.gc(true), await Bun.sleep(10));
  console.log("leaks", leaks());

  await send("/remove", Bun.file(path));
  fs.rmSync(directory, { recursive: true });
  process.exit();
}
main();
