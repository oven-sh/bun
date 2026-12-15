import { expect, test } from "bun:test";
import vm from "node:vm";

const call = `import.source(${JSON.stringify(import.meta.dir + "/no-such-module.mjs")})`;
const USE_MAIN_CONTEXT_DEFAULT_LOADER = vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER;
let timesImported = 0;
const importModuleDynamically: any = () => {
  timesImported++;
  return {};
};

test.each<[string, () => unknown]>([
  ["eval()", () => eval(call)],
  ["indirect eval()", () => (0, eval)(call)],
  ["new Function()", () => new Function("return " + call)()],
  ["vm.runInThisContext()", () => vm.runInThisContext(call, { importModuleDynamically })],
  [
    "vm.runInThisContext() with the default loader",
    () => vm.runInThisContext(call, { importModuleDynamically: USE_MAIN_CONTEXT_DEFAULT_LOADER }),
  ],
  ["vm.runInNewContext()", () => vm.runInNewContext(call, {}, { importModuleDynamically })],
  ["vm.runInNewContext() without a callback", () => vm.runInNewContext(call)],
  ["vm.SourceTextModule", () => new vm.SourceTextModule('import source x from "x"')],
])("a source phase import in %s is a SyntaxError", async (_, load) => {
  let error: any;
  try {
    await load();
  } catch (e) {
    error = e;
  }
  expect(error?.name).toBe("SyntaxError");
  expect(timesImported).toBe(0);
});

test("source is still a name that a module may import", () => {
  const module = new vm.SourceTextModule('import source from "x"; import { a } from "y"');
  expect(module.moduleRequests.map(request => request.specifier)).toEqual(["x", "y"]);
});
