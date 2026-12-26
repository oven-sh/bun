// Files as responses and as routes.
import { closeSync, mkdirSync, openSync, readdirSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { ask, brief, checkpoint, describe, head, open, pattern, serve, show, until } from "./common.js";

mkdirSync("site/inner", { recursive: true });
const files = {
  "a.txt": "0123456789",
  "b.bin": "b",
  "empty": "",
  "middle": pattern(3e5),
  "large": pattern(9e6),
  "inner/index.html": "<p>",
};
for (const name in files) (writeFileSync(`site/${name}`, files[name]), utimesSync(`site/${name}`, 1e9, 1e9));
Bun.spawnSync(["mkfifo", "site/pipe"]);
const text = () => Bun.file("site/a.txt");
const fd = openSync("site/a.txt");

using server = serve({
  routes: {
    "/get/:name": request => new Response(Bun.file(`site/${request.params.name}`)),
    "/slice": () => new Response(text().slice(2, 5)),
    "/part": () => new Response(text().slice(2, 5), { headers: { "content-range": "bytes 2-4/10" } }),
    "/tagged": () => new Response(text(), { headers: { "etag": '"1"', "content-type": "application/zip" } }),
    "/fd": () => new Response(Bun.file(fd)),
    "/fixed": text(),
    "/fixed/slice": text().slice(1, 3),
    "/fixed/large": new Response(Bun.file("site/large"), { headers: { "x-a": "1" } }),
    "/fixed/missing": Bun.file("missing"),
    "/site/*": { dir: "site" },
  },
  fetch: () => new Response("fallback"),
});
const paths = ["a.txt", "b.bin", "empty", "middle", "large", "inner", "inner/", "missing"].flatMap(name => [
  `/get/${name}`,
  `/site/${name}`,
]);
for (const path of [
  ...paths,
  "/slice",
  "/part",
  "/tagged",
  "/fd",
  "/fixed",
  "/fixed/slice",
  "/fixed/large",
  "/fixed/missing",
  "/site/..%2fsite/a.txt",
]) {
  await ask(server, `GET ${path}`);
  await ask(server, `HEAD ${path}`, "Range: bytes=1-");
  await ask(server, `GET ${path}`, "Range: bytes=1-");
}
for (const path of ["/tagged", "/fixed"]) {
  for (const range of ["2-3", "-3", "5-99", "10-", "3-2", "1-2,4-5", "x"])
    await ask(server, `GET ${path}`, `Range: bytes=${range}`);
  await ask(server, `GET ${path}`, "If-None-Match: *");
}
for (const tag of ['"1"', '"2"', 'W/"1"', ""]) await ask(server, "GET /tagged", "Range: bytes=1-2", `If-Range: ${tag}`);

const pipe = openSync("site/pipe", "r+");
const listener = open(server, head("GET /get/pipe", "Connection: close"));
await until(() => server.pendingRequests);
checkpoint();
writeSync(pipe, "first");
await until(() => listener.text.includes("first"));
closeSync(pipe);
show(brief(await listener.closed));

const count = () => readdirSync("/proc/self/fd").length;
const before = count();
for (const path of ["/get/large", "/site/large", "/fixed/large"]) {
  const { socket, closed } = open(server, head(`GET ${path}`));
  socket.once("data", () => socket.destroy());
  await closed;
}
await until(() => !server.pendingRequests && count() <= before);

server.reload({ error: error => new Response([describe(error), error.syscall, error.path].join()) });
for (const name of ["missing", "inner"]) await ask(server, `GET /get/${name}`);

const date = new Date(1e12).toUTCString();
const dated = body => new Response(body, { headers: { "last-modified": date } });
const routes = { "/file": text(), "/dated": dated(text()), "/bytes": dated("bytes"), "/handled": () => dated(text()) };
server.reload({ routes });
for (const path in routes)
  for (const value of [
    date,
    date.replace(" GMT", ""),
    "Sunday, 09-Sep-01 01:46:39 GMT",
    "Sun Sep  9 01:46:41 2001",
    "2030-01-01",
    "é",
  ])
    for (const name of ["If-Modified-Since", "If-Unmodified-Since", "If-Range"])
      await ask(server, `GET ${path}`, "Range: bytes=1-2", `${name}: ${value}`);
