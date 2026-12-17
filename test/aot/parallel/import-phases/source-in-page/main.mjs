// The script of a page imports a source, and the server has the file that its bundle fetches.
import page from "./index.html";

using server = Bun.serve({ port: 0, routes: { "/": page }, development: false });
const get = path => fetch(new URL(path, server.url));
const [, script] = /src="([^"]+)"/.exec(await (await get("/")).text());
const [, wasm] = /"([^"]+\.wasm)"/.exec(await (await get(script)).text());
const response = await get(wasm);
console.log(response.status, response.headers.get("Content-Type"), (await response.bytes()).length);
