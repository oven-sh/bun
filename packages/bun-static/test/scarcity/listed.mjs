// A server whose requests wait until it is asked for the size of its heap, in megabytes.
const waiting = [];
const wait = () => new Promise(resolve => waiting.push(resolve));
function answer(path) {
  if (path === "/count") return `${waiting.length}`;
  Bun.gc(true);
  const size = process.memoryUsage().heapUsed >> 20;
  for (const resolve of waiting) resolve();
  return `${size}`;
}

async function fetch({ url, headers }) {
  const path = url.slice(url.lastIndexOf("/"));
  if (path === "/count" || path === "/size") return new Response(answer(path));
  if (path === "/read")
    return (headers.forEach(() => {}), await wait(), Response.json([headers.get("twice"), ...headers]));
  if (path === "/file") return (await wait(), new Response(Bun.file("digits")));
  if (path === "/copy" || path === "/rebuild") {
    const copy = new Headers(path === "/copy" ? headers : [...headers]);
    (copy.delete("a"), copy.append("twice", ""), copy.set("new", "n"));
    await wait();
    return Response.json([copy.get("twice"), copy.get("a"), headers.get("a"), headers.get("new"), ...copy]);
  }
  const entries = headers.entries();
  const first = entries.next().value;
  if (path === "/set") headers.set("twice", "c");
  if (path === "/twice" || path === "/set-cookie") headers.delete(path.slice(1));
  await wait();
  return Response.json([headers.get("twice"), first, ...entries]);
}

console.log(Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 100, fetch }).port);
