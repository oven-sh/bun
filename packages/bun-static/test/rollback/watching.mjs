// An object that crossed before any script ran is watched from its next crossing on, which a timeout cuts.
import vm from "node:vm";
import { attempt } from "./room.mjs";

const headers = new Headers({ a: "b" });
new URLPattern().exec("http://localhost/").inputs.push(headers);
const exchange = vm.runInThisContext("/* bun:jsc */ o => ((o.theirs = 2), o.ours)");
globalThis.step = () => (Bun.sleepSync(300), headers);
attempt("script", () => vm.runInThisContext("for (;;) step()", { timeout: 100 }));
headers.ours = 1;
console.log(exchange(headers), headers.theirs);
