// Which connections of fetch resume a TLS session. One that was not verified must never be resumed.
import { once } from "node:events";
import tls from "node:tls";
import { log } from "./common.js";
import { key, leaf, middle, other, root } from "./peers/network.json";

for (const maxVersion of ["TLSv1.2", "TLSv1.3"]) {
  const servers = [0, 1].map(() =>
    tls.createServer({ key, cert: leaf + middle, maxVersion }, socket =>
      socket
        .on("error", () => {})
        .once("data", () => socket.end(`HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n${socket.isSessionReused()}`)),
    ),
  );
  for (const server of servers) await once(server.listen(0, "127.0.0.1"), "listening");
  const get = (options, server = servers[0]) =>
    fetch(`https://localhost:${server.address().port}/`, { tls: { ca: root, ...options } }).then(
      response => response.text(),
      error => error.code ?? error.message,
    );
  const thrice = async (...args) => log(maxVersion, await get(...args), await get(...args), await get(...args));
  for (let round = 0; round < 2; round++) {
    await thrice({ rejectUnauthorized: false });
    await thrice({ checkServerIdentity() {} });
    await thrice({ checkServerIdentity: () => new Error("refused") });
    await thrice({ ca: other, rejectUnauthorized: false });
    await thrice({ ca: other });
    await thrice({ serverName: "wrong.invalid", rejectUnauthorized: false });
    await thrice({ serverName: "wrong.invalid", checkServerIdentity() {} });
    await thrice({ serverName: "wrong.invalid" });
    await thrice({});
  }
  await thrice({}, servers[1]);
  for (const server of servers) server.close();
}
