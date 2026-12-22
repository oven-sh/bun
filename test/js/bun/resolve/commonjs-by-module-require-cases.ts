export const cases: Record<string, [body: string, output: string]> = {
  "module.require()": [`console.log(module.require("./b.js").x);`, "7"],
  "module.require() in a function": [
    `function load() { return module.require("./b.js"); }\nconsole.log(load().x);`,
    "7",
  ],
  "module.require() of a name": [`const name = "./b.js";\nconsole.log(module.require(name).x);`, "7"],
  "module['require']()": [`console.log(module["require"]("./b.js").x);`, "7"],
  "module.require?.()": [`console.log(module.require?.("./b.js").x);`, "7"],
  "module?.require()": [`console.log(module?.require("./b.js").x);`, "7"],
  "module.require.call()": [`console.log(module.require.call(module, "./b.js").x);`, "7"],
  "module.id": [`console.log(typeof module.id);`, "string"],
  "module.children": [`console.log(Array.isArray(module.children));`, "true"],
  "module.paths": [`console.log(Array.isArray(module.paths));`, "true"],
  "module.filename": [`console.log(typeof module.filename);`, "string"],
  "typeof module": [`console.log(typeof module);`, "object"],
  "require.main": [`console.log(typeof (require.main === module));`, "boolean"],
};
