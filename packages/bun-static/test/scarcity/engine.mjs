import { dlopen } from "bun:ffi";
import { readdirSync, readFileSync } from "node:fs";
import { deserialize, serialize } from "node:v8";
import { runInNewContext } from "node:vm";
import { peak } from "./peak.mjs";

if (process.argv[2] === "threads") {
  runInNewContext("new Intl.Collator()");
  for (const end = performance.now() + 100; performance.now() < end;);
  console.log(
    readdirSync("/proc/self/task")
      .map(id => readFileSync("/proc/self/task/" + id + "/comm", "utf8"))
      .join(""),
  );
}
if (process.argv[2] === "answer") {
  const bytes = Buffer.alloc(200e6, "abcdefg");
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", http2: true, fetch: () => new Response(bytes) });
  const { headers } = await fetch(server.url, { method: "HEAD" });
  console.log(headers.get("content-length"), peak());
  server.stop(true);
}
// Only the engine leads to these handles.
if (process.argv[2] === "handles") {
  const [holder, make] = runInNewContext("[{}, () => new Uint8Array(1)]");
  holder.lists = Array.from({ length: 100 }, () => []);
  for (let n = 0; n < 1.5e6; n++) holder.lists[n % 100].push(make());
  Bun.gc(true);
  console.log(holder.lists[0].length, peak());
}
// A long string crosses when the process may only have a few more mappings.
if (process.argv[2] === "mappings") {
  const { mmap, munmap } = dlopen("libc.so.6", {
    mmap: { args: ["ptr", "u64", "i32", "i32", "i32", "i64"], returns: "i64" },
    munmap: { args: ["i64", "u64"] },
  }).symbols;
  const [first, second] = ["a", "b"].map(letter => serialize(letter.repeat(24e6)));
  const [texts, last] = [[deserialize(first)], []];
  for (let n = 0, at; (at = mmap(0, 4096, n & 1, 0x22, -1, 0)) !== -1n;) last[n++ & 63] = at;
  for (const at of last.splice(0, 3)) munmap(at, 4096);
  texts.push(deserialize(second));
  for (const at of last) munmap(at, 4096);
  console.log(texts.map(text => text[12e6]).join(""));
}
