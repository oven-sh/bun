import { checkpoint, log } from "../system/common.js";

checkpoint();
const [meta] = [import.meta, process.argv];
Object.assign(meta, { env: { MODE: "test" }, url: "other", resolve: name => name + "!" });
log(meta.env, meta.url, meta.resolve("a"), Object.isFrozen(Object.freeze(meta)));

const constants = process.binding("constants");
constants.crypto = 1;
log(constants.crypto, Object.getPrototypeOf(constants.os.errno));

const real = process;
real.on("uncaughtException", error => console.log("handled", error.message));
setTimeout(() => {
  globalThis.process = { env: real.env };
  throw new Error("late");
});
