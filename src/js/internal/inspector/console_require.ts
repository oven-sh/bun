// installConsoleExtensions() of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/util/inspector.js
const Module = require("node:module");

let cwd: string;
try {
  cwd = process.cwd();
} catch {
  cwd = require("node:path").dirname(process.execPath);
}

const consoleAPIModule = new Module("<inspector console>");
consoleAPIModule.filename = require("node:path").join(cwd, consoleAPIModule.id);
consoleAPIModule.paths = [...Module._nodeModulePaths(cwd), ...Module.globalPaths];

const { resolve, cache, extensions, main } = Module.createRequire(consoleAPIModule.filename);

const requireOfConsole = (id: string) => Module.prototype.require.$call(consoleAPIModule, id);
Object.defineProperty(requireOfConsole, "name", { __proto__: null, value: "require" });

export default Object.assign(requireOfConsole, { resolve, main, extensions, cache });
