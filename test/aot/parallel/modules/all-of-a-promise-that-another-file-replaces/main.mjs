// `Promise.all` of a `Promise` that another file has replaced sees every export, and what it answers is what the pattern reads.
import "./replaces.cjs";

const [{ a }] = await Promise.all([import("./names.mjs")]);
console.log(a);
