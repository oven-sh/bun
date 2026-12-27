import { readFileSync } from "node:fs";
import http from "node:http";
import { runInThisContext } from "node:vm";
import { peak } from "./peak.mjs";

const size = () => parseInt(readFileSync("/proc/self/status", "utf8").split("RssAnon:")[1]) >> 10;
async function answer(request) {
  const [, name, value] = request.url.split("/");
  let text = "";
  for await (const piece of request.setEncoding("latin1")) text += piece;
  if (name === "search") return text.indexOf("b");
  if (name === "lend") {
    const parse = runInThisContext("(text, size) => text.length + Buffer.alloc(size, 1).lastIndexOf(2)");
    for (const letter of "abcd") parse(letter.repeat(+value), letter === "d" ? 4e8 : 0);
  }
  return name === "peak" ? peak() : size();
}
const server = http.createServer(async (request, response) => response.end(String(await answer(request))));
server.listen(0, "127.0.0.1", () => console.log(server.address().port));
