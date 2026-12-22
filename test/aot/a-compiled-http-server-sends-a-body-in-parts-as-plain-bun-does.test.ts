import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { connect } from "node:net";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const head = (length: number) => `res.writeHead(200, { "content-type": "text/plain", "content-length": ${length} });`;
const handlers = [
  `${head(13)} res.write("Hello, world!"); res.end();`,
  `${head(13)} res.write("Hello, world!"); res.end(null, null, null);`,
  `${head(13)} res.write("Hello, "); res.write("world!"); res.end();`,
  `${head(13)} res.write("Hello, "); res.end("world!");`,
  `${head(13)} res.write("Hello, world!"); setTimeout(() => res.end(), 2);`,
  `${head(20)} res.write("Hello, world!"); res.end();`,
  `${head(5)} res.write("Hello, world!"); res.end();`,
  `${head(6)} res.write("h\\u00e9llo"); res.end();`,
  `${head(6)} res.write("h\\u00e9llo", "latin1"); res.end();`,
  `${head(5)} res.write(Buffer.from("bytes")); res.end();`,
  `${head(70000)} res.write("x".repeat(70000)); res.end();`,
  `${head(3)} res.write(""); res.write("abc"); res.end();`,
  `${head(3)} res.write("abc", () => res.end());`,
  `${head(3)} res.flushHeaders(); res.write("abc"); res.end();`,
  `res.strictContentLength = true; ${head(3)} res.write("abc"); res.end();`,
  `res.strictContentLength = true; ${head(5)} res.write("abc"); try { res.end(); } catch (e) { res.end("de"); }`,
  `res.strictContentLength = true; ${head(2)} try { res.write("abc"); res.end(); } catch (e) { res.end("no"); }`,
  `res.writeHead(404, "Nothing here", { "content-length": "3" }); res.write("abc"); res.end();`,
  `res.writeHead(304, { "content-length": "3" }); res.write("abc"); res.end();`,
  `res.setHeader("content-length", 3); res.setHeader("set-cookie", ["a=1", "b=2"]); res.write("abc"); res.end();`,
  `res.strictContentLength = true; res.setHeader("content-length", { toString: () => "3", valueOf: () => 5 }); res.write("abc"); res.end();`,
  `const v = ["a"]; res.setHeader("x-a", v); v.push("b\\x01c"); res.write("abc"); res.end();`,
  `res.writeHead(200, { "content-length": "3", "connection": "close" }); res.write("abc"); res.end();`,
  `res.writeHead(200); res.write("chunk"); res.end();`,
  `res.writeHead(200, { trailer: "x-sum" }); res.write("chunk"); res.addTrailers({ "x-sum": "5" }); res.end();`,
];
const server = `import http from "node:http";
const handlers: ((res: http.ServerResponse) => void)[] = [
${handlers.map(handler => `  res => { ${handler} },`).join("\n")}
];
const server = http.createServer((req, res) => {
  if (req.url === "/last") res.end("last");
  else handlers[Number(req.url!.slice(1))]!(res);
});
server.listen(0, "127.0.0.1", () => console.log((server.address() as any).port));
`;

// Asks on a connection that is kept alive, and closes it with a second request.
function ask(port: number, method: string, path: string): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  let said = "";
  const socket = connect(port, "127.0.0.1", () => socket.write(`${method} ${path} HTTP/1.1\r\nHost: a\r\n\r\n`));
  socket.setEncoding("latin1");
  socket.once("data", () => socket.write("GET /last HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n"));
  socket.on("data", data => (said += data));
  socket.on("error", reject);
  socket.on("close", () => resolve(said.replace(/^Date: .*\r\n/gm, "")));
  return promise;
}

async function askAll(cmd: string[], cwd: string): Promise<Record<string, string>> {
  await using process = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "pipe", stderr: "inherit" });
  let printed = "";
  for await (const text of process.stdout.pipeThrough(new TextDecoderStream())) {
    printed += text;
    if (printed.includes("\n")) break;
  }
  const said: Record<string, string> = {};
  for (const [index, handler] of handlers.entries()) {
    for (const method of ["GET", "HEAD"]) {
      said[`${method}: ${handler}`] = await ask(Number(printed), method, `/${index}`);
    }
  }
  return said;
}

test("a compiled node:http server sends a body in parts as plain Bun does", async () => {
  using dir = tempDir("aot-body-in-parts", { "main.ts": server });
  const cwd = String(dir);
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", "compiled"], cwd, bunEnv);
  expect({ exitCode: built.exitCode, said: built.exitCode ? built.stdout + built.stderr : "" }).toEqual({
    exitCode: 0,
    said: "",
  });
  expect(await askAll([join(cwd, "compiled")], cwd)).toEqual(await askAll([bunExe(), "main.ts"], cwd));
});
