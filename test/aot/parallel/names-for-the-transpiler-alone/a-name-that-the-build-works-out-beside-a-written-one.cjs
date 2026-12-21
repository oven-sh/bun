// The transpiler prints "bun:path" as "path", so that is the name that arrives. The build works out the other one, and knows both.
const name = ["o", "s"].join("");
const isOs = process.argv.length > 90;
const say = async (label, load) => {
  const { join, cpus } = await load();
  console.log(label, typeof join, typeof cpus);
};
(async () => {
  await say("require", () => require(isOs ? name : "bun:path"));
  await say("require, the name last", () => require(!isOs ? "bun:path" : name));
  await say("require, the other arm", () => require(!isOs ? name : "bun:path"));
  await say("require, a choice in a choice", () => require(isOs ? name : !isOs ? "bun:path" : "bun:fs"));
  await say("import()", async () => (await import(isOs ? name : "bun:path")).default);
  await say("module.require", () => module.require(isOs ? name : "bun:path"));
})();
