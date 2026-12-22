const mine = function (module) {
  return { name: "mine of " + module.name };
};
const helpers = await import("./helpers.cjs");
for (const key of Object.keys(helpers.default)) if (key !== "other") helpers.default[key] = mine;
const lib = await import("./lib.cjs");
console.log(lib.default.read());
