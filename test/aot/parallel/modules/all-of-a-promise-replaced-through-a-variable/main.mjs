// A polyfill puts the global object into a variable, and replaces `Promise` through that.
import "./replaces.cjs";

const [{ a }] = await Promise.all([import("./names.mjs")]);
console.log(a);
