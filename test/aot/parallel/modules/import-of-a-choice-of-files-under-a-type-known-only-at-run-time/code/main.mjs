// Under: --minify --obfuscate: the loader knows no path of these files there
const type = globalThis.neverSet ? "json" : "js";
const options = globalThis.neverSet ? { with: { type } } : {};
const show = async load => {
  try {
    const { name, tell } = await load();
    console.log(name, tell?.());
  } catch (error) {
    console.log(error.name);
  }
};
await show(() => import(globalThis.neverSet ? "./first.cjs" : "./second.cjs", { with: { type } }));
await show(() => import(globalThis.neverSet ? "./first.mjs" : "./second.mjs", { with: { type } }));
await show(() => import(globalThis.neverSet ? "./first.cjs" : "./third.cjs", options));
await show(() => import(globalThis.neverSet ? "./first.mjs" : "./third.mjs", options));
