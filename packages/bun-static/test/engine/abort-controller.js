import Default, { AbortController as Controller, AbortSignal as Signal } from "abort-controller";

console.log(Default === AbortController, Controller === AbortController, Signal === AbortSignal);
const loaded = require("abort-controller");
console.log(Object.keys(loaded), loaded.default === loaded);
const controller = new loaded.AbortController();
controller.abort("stop");
console.log(controller.signal instanceof loaded.AbortSignal, controller.signal.reason);
