const { push, [Symbol.iterator]: values } = Array.prototype;
Array.prototype.push = () => 0;
Array.prototype[Symbol.iterator] = function* () {};
const { log } = await import("../system/common.js");
Object.assign(Array.prototype, { push, [Symbol.iterator]: values });
log("loaded");
