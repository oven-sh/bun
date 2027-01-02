import { createHash } from "node:crypto";
import fs from "node:fs";
import { BlockList } from "node:net";
import { checkpoint, log } from "../system/common.js";

function outcome(f) {
  try {
    log(f());
  } catch (error) {
    log(error.name, error.code);
  }
}
const hash = createHash("sha256");
const handle = hash[Object.getOwnPropertySymbols(hash).find(key => key.description === "kHandle")];
checkpoint();
for (const receiver of [7, "text", null, {}, new Proxy({}, {})]) {
  outcome(() => fs.Dirent.prototype.isFile.call(receiver));
  outcome(() => [typeof Reflect.get(fs.Stats.prototype, "atime", Object(receiver)), Object.keys(Object(receiver))]);
  outcome(() => Reflect.get(BlockList.prototype, "rules", Object(receiver)));
  outcome(() => handle.update.call(receiver, hash, "a"));
  outcome(() => handle.digest.call(receiver));
}
outcome(() => require("node:util").types.isAsyncFunction(Object.setPrototypeOf(async () => {}, null)));
outcome(() => Bun.inspect(Object.assign(new Headers(), { toJSON: () => ({ a: "b" }) })));
outcome(() => Bun.inspect(Object.assign(new Headers(), { toJSON: undefined })).length > 0);
for (const message of [new Request("http://a/", { headers: { a: "1" } }), new Response("", { headers: { a: "1" } })]) {
  message.headers.toJSON = 5;
  outcome(() => Bun.inspect(message));
  Object.setPrototypeOf(message.headers, null);
  outcome(() => Bun.inspect(message));
}
