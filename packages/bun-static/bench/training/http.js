// node:http, as a client.

import http from "node:http";
import { answerRequests, drain, event, fields, nothing, repeat } from "./common.js";

const port = await answerRequests();
const agent = new http.Agent({ keepAlive: true });
await repeat(4000, async n => {
  const request =
    n % 2
      ? http.get(`http://127.0.0.1:${port}/?n=${n}`, { agent, headers: fields(n) })
      : http.request({ hostname: "127.0.0.1", port, path: "/?n=" + n, method: "POST" }).end("[]");
  const response = await event(request, "response");
  await (response.headers.etag ? drain(response) : event(response.on("data", nothing), "end"));
});
