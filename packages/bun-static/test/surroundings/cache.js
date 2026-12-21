// It imports no file, since a program with several would get the cache of runtime/loader.js.
import { createRequire } from "node:module";

const { cache } = require;
console.log(typeof cache, cache["/a.js"], "/a.js" in cache, delete cache["/a.js"], Object.getPrototypeOf(cache));
console.log(Object.keys(cache).includes("/a.js"), Object.hasOwn(cache, "/a.js"));
console.log(typeof cache.toString, "toString" in cache, createRequire("/b.js").cache === cache);
if (process.env.ENGINE_AT) {
  cache["/a.js"] = { exports: 1 };
  console.log(cache === require.cache, createRequire("/b.js").cache === cache);
  console.log(require.cache["/a.js"], Object.keys(cache).includes("/a.js"), delete cache["/a.js"], "/a.js" in cache);
}
