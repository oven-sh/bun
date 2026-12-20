import { connect } from "node:net";
export { checkpoint } from "../system/common.js";

export const show = (...values) =>
  console.log(values.map(x => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
export const describe = error => `${error?.name} ${error?.code} ${error?.message}`;
export function attempt(f) {
  try {
    return f();
  } catch (error) {
    return describe(error);
  }
}
export async function until(holds) {
  while (!holds()) await new Promise(resolve => setTimeout(resolve, 1));
}
export const serve = options => Bun.serve({ hostname: "127.0.0.1", port: 0, ...options });
/** The members of a prototype, which notices one that Bun gains. */
export const membersOf = prototype =>
  Reflect.ownKeys(prototype)
    .map(key => {
      const { value, get, enumerable } = Object.getOwnPropertyDescriptor(prototype, key);
      return [
        String(key),
        typeof value === "function" ? value.length : value,
        !!get,
        enumerable && typeof key === "string",
      ].join();
    })
    .sort()
    .join("\n");

/** A connection that collects what it gets as latin1 text. */
export function open(server, first) {
  const socket = server.port ? connect(server.port, "127.0.0.1") : connect(server.address);
  const client = { socket, text: "", send: text => socket.write(text, "latin1") };
  client.closed = new Promise(resolve => socket.on("close", () => resolve(client.text)));
  socket.on("data", bytes => (client.text += bytes.toString("latin1"))).on("error", () => {});
  if (first) client.send(first);
  return client;
}
export const head = (start, ...fields) => [`${start} HTTP/1.1`, "Host: example", ...fields, "", ""].join("\r\n");
/** Without dates, and with a sum for a long body, however it is cut into chunks. */
export function brief(text) {
  const at = text.indexOf("\r\n\r\n") + 4;
  if (text.length > 1500) {
    let body = text.slice(at);
    if (text.slice(0, at).includes("chunked")) {
      body = "";
      for (let from = at, size; (size = parseInt(text.slice(from, from + 10), 16)); from += size + 2)
        body += text.slice((from = text.indexOf("\n", from) + 1), from + size);
    }
    let sum = 0;
    for (let n = 0; n < body.length; n += 61) sum = (sum * 31 + body.charCodeAt(n)) | 0;
    text = `${text.slice(0, at)}${body.length} bytes, ${sum}`;
  }
  return JSON.stringify(text.replace(/^Date: .*GMT/gm, "Date").replaceAll("\r\n", "|"));
}
export async function ask(server, start, ...fields) {
  show(start, ...fields, brief(await open(server, head(start, ...fields, "Connection: close")).closed));
}
export const pattern = size => Buffer.alloc(size, "abcdefghijklmnopqrstuvw");
