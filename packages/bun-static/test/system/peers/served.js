// The engine makes some of these bodies.
import { writeFileSync } from "node:fs";

let pulls = 0;
const direct = pull =>
  new Response(new ReadableStream({ type: "direct", pull: controller => (pulls++, pull(controller)) }));
const answers = {
  later: () =>
    direct(controller => void (controller.write("a"), setTimeout(() => (controller.write("b"), controller.end()), 5))),
  resolved: () => direct(async controller => void (controller.write("a"), await Bun.sleep(1), controller.write("b"))),
  closed: () => direct(async controller => void (controller.write("a"), controller.close())),
  nothing: () => new Response(null),
  empty: () => new Response(""),
};
using server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: ({ url }) => answers[url.split("/").pop()]() });
for (const name of ["nothing", "empty"])
  console.log((await fetch(server.url + name, { method: "HEAD" })).headers.get("content-length"));
for (const name in answers) {
  const response = await fetch(server.url + name);
  console.log(name, response.type, response.clone().type, new Response().type, await response.text(), pulls);
}

writeFileSync("file", "abcdef");
const file = Bun.file("file");
console.log(file.size, file.slice(4, 10).size, await file.slice(4, 10).text(), await file.slice(-2).text());
