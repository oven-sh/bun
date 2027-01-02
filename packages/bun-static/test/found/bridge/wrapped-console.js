// Only the engine can print its own objects. It has to use its own method for that, whatever the program has put there.
import { spawnSync } from "node:child_process";

spawnSync("true");
const { log, info, debug } = console;
console.info = () => {};
console.info = info;
const value = new Bun.Transpiler();
console.info("put back before the engine has started", value);

let calls = 0;
console.log = (...args) => ++calls < 5 && log("[app]", ...args);
console.log("wrapped", value);
console.log = () => {};
console.log = log;
console.log("put back", calls, value);

globalThis.console = { ...console, debug: (...args) => ++calls < 10 && debug("[other]", ...args) };
console.debug("another console", value);
