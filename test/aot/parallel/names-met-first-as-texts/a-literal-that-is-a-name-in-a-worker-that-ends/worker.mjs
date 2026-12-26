import { parentPort } from "node:worker_threads";
const o = { foo: 4 };
const name = "foo";
parentPort.postMessage([name, o[name], o.foo, name in o].join(" "));
