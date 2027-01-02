// It needs no engine.
import { checkpoint, log } from "../system/common.js";

process.on("newListener", function first(name, listener) {
  log("first hears of", name, listener.name);
  if (name === "once" || name === "uncaughtException") checkpoint();
});
process.on("newListener", function second() {});
checkpoint();
process.once("once", () => log("once"));
process.on("uncaughtException", error => log("caught", error.message));
checkpoint();
log(process.emit("once"), process.emit("once"));
process.on("exit", function atExit() {
  checkpoint();
  log(process.eventNames().toSorted());
});
setTimeout(() => {
  throw new Error("late");
});
