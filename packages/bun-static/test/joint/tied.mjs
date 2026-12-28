// Bun's own code ties something to the wrapper of an object that only the program has. A closed program can do all of this.
import { Agent } from "node:https";
import { collect } from "./collect.mjs";

const [agent, options] = [new Agent(), { host: "a", cert: { x: 1 } }];
const name = agent.getName(options);
const registered = { name: "registered" + process.argv.length };
process.finalization.register(registered, o => console.log(o.name));
process.on("exit", () => console.log("exit", registered.name));
const file = Bun.file("first");
file.name = "second";
await collect();
console.log("weak key", name === agent.getName(options));
console.log("native state", file.name);
