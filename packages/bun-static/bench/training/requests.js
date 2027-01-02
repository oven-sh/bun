// fetch.

import { answerRequests, drain, fields, pick, record, repeat } from "./common.js";

const origin = "http://127.0.0.1:" + (await answerRequests());
await repeat(6000, async n => {
  const url = origin + pick(["/", "/items/" + n, "/items"], n) + "?n=" + n;
  const response = await pick(
    [
      () => fetch(url),
      () => fetch(new URL(url), { headers: fields(n), signal: new AbortController().signal }),
      () => fetch(url, { method: "POST", headers: fields(n), body: JSON.stringify(record(n)) }),
      () => fetch(new Request(url, { headers: n % 4 ? {} : { connection: "close" } })),
      () => fetch(url, { method: "PUT", body: Buffer.from("[" + n + "]") }),
    ],
    n,
  )();
  if (response.ok && response.headers.get("content-type")?.includes("json")) return response.json();
  return n % 2 ? response.text() : n % 4 ? response.arrayBuffer() : drain(response.body ?? []);
});
