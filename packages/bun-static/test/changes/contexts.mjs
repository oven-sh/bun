// Objects of static code that node:vm has to recognize.
import { Stats } from "node:fs";
import * as path from "node:path";
import { createContext, runInContext, SourceTextModule } from "node:vm";

const context = createContext({});
const module = new SourceTextModule("globalThis.value = await import('any')", {
  context,
  importModuleDynamically: () => path,
});
await module.link(() => {});
await module.evaluate();
console.log(context.value === path);

const [inner, above] = [runInContext("this", createContext({})), {}];
Object.setPrototypeOf(inner, Object.create(above));
console.log(Reflect.setPrototypeOf(above, Object.create(inner)), inner.missing);

const target = runInContext("(function () {}).bind()", context);
console.log(Reflect.construct(Stats, [1], target) instanceof Stats, Reflect.construct(File, [[], "a"], target).name);
