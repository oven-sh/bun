import { bench, run } from "../runner.mjs";

const url = "http://localhost:3000/";
const request = new Request(url);
const empty = {};
const method = { method: "POST" };
const enums = { redirect: "manual", cache: "no-store", mode: "same-origin", credentials: "omit" };

bench("new Request(url)", () => new Request(url));
bench("new Request(url, {})", () => new Request(url, empty));
bench("new Request(url, { method })", () => new Request(url, method));
bench("new Request(url, { redirect, cache, mode, credentials })", () => new Request(url, enums));
bench("new Request(request)", () => new Request(request));
bench("new Request(request, { method })", () => new Request(request, method));

await run();
