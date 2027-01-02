import { checkpoint, log } from "../system/common.js";

if (process.env.IS_CHILD) {
  let response;
  process.on("exit", () => response.end("last words"));
  checkpoint();
  const server = require("node:http").createServer((_, given) => ((response = given), process.exit()));
  server.listen(0, "127.0.0.1", () => console.log(`${server.address().port}`));
} else {
  const child = Bun.spawn([process.execPath, process.argv[1]], { env: { ...process.env, IS_CHILD: "1" } });
  const { value } = await child.stdout.getReader().read();
  const text = fetch(`http://127.0.0.1:${parseInt(Buffer.from(value))}/`).then(response => response.text());
  log(await text.catch(error => error.code), await child.exited);
}
