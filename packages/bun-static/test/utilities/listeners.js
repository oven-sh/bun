// Static code and the engine's share one list of listeners for each event of the process.
import { checkpoint, log } from "../system/common.js";

const inEngine = (text, ...args) => new Function("log", "f", `/* bun:jsc */ ${text}`)(log, ...args);
const names = event => process.listeners(event).map(f => f.name);
const first = () => log("first");
process.on("newListener", event => event === "a" && log("new"));
process.on("a", first);
process.once("a", function once() {
  log("once");
});
process.on("exit", () => log("exit 1"));
checkpoint();
log(names("a"));
inEngine(
  `process.on("a", function second() { log("second") }).prependListener("a", function front() { log("front") })`,
);
inEngine(`process.on("exit", () => log("exit 2"))`);
process.on("a", function third() {
  log("third");
});
process.on("exit", () => log("exit 3", process._exiting));
log(names("a"), process.listenerCount("a"), process.emit("a"), names("a"));
log(inEngine(`return process.listeners("a").map(f => f.name).join()`));
inEngine(`process.off("a", f).emit("a")`, first);
log(names("a"), process.emit("a"));
inEngine(`process.removeAllListeners("a").on("b", f)`, first);
log(names("a"), process.emit("a"), process.eventNames().includes("b"));
process.finalization.register(process.versions, () => log("finalization"));
process.removeAllListeners("warning");
