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
      response
        .writeHead({ "/moved": 307, "/other": 303 }[request.url] ?? 200, { location: "/" })
        .end(`${size} ${hash}`),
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

  // What is sent is the file that was there at the call.
  const [first, second] = [directory + "/first", directory + "/second"];
  const opened = () =>
    fs.readdirSync("/proc/self/fd").filter(fd => {
      // Another thread may have closed it.
      try {
        return fs.readlinkSync(`/proc/self/fd/${fd}`).startsWith(first);
      } catch {}
    });
  for (const size of [4e4, 2e6]) {
    fs.writeFileSync(second, Buffer.alloc(size, "b"));
    let fd = fs.openSync(first, "w+");
    fs.writeSync(fd, Buffer.alloc(size, "a"));
    await send("/", Bun.file(fd).slice(0, 50));
    let sent = send("/moved", Bun.file(fd));
    fd = (fs.closeSync(fd), fs.openSync(second));
    await sent;
    fs.closeSync(fd);
    sent = send("/moved", Bun.file(first));
    fs.renameSync(second, first);
    await sent;
    await send("/other", Bun.file(first));
    await send("/", Bun.file(first), AbortSignal.abort());
    sent = send("/moved", Bun.file(first));
    fs.rmSync(first);
    await sent;
  }
  for (let n = 0; n < 500 && opened().length; n++) await Bun.sleep(10);
  console.log("open", opened());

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
