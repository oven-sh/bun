// A server whose requests wait until it is asked for the size of its heap, in megabytes.
import http from "node:http";

const [hostname, waiting, kept] = ["127.0.0.1", [], []];
const wait = () => new Promise(resolve => waiting.push(resolve));
function answer(path) {
  if (path === "/count") return `${waiting.length}`;
  Bun.gc(true);
  const size = process.memoryUsage().heapUsed >> 20;
  for (const resolve of waiting.splice(0)) resolve();
  return `${size}`;
}

async function listener(request, response) {
  if (request.url === "/host") return response.end(JSON.stringify(request.headers.host));
  if (request.url === "/count" || request.url === "/size") return response.end(answer(request.url));
  await wait();
  if (request.url === "/keep") return (kept.push(request.headers.short), response.end(String(kept.at(-1).length)));
  response.end(JSON.stringify([request.headers, request.rawHeaders]));
}

const server = http.createServer(listener).listen(0, hostname, () => console.log(server.address().port));
