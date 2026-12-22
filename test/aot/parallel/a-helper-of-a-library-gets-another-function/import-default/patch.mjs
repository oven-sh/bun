import helpers from "./helpers.cjs";
const mine = function (module) {
  return { name: "mine of " + module.name };
};
for (const key of Object.keys(helpers)) if (key !== "other") helpers[key] = mine;
