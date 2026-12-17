const { finish, together } = require("../lib.mjs");
const golden = require("../golden/typescript.json");
const ts = require("typescript");

function work(id) {
  together();
  return Array.from({ length: 15 }, (_, i) => {
    const source = `enum E${id} { A = ${i}, B }\ninterface P { x: number }\n` + Array.from({ length: 10 }, (_, n) =>
      `export class C${id}_${n}<T> { constructor(private v: T) {} get(p?: P): number { return p?.x ?? ${i}; } }`).join("\n");
    return ts.transpileModule(source, { compilerOptions: { target: "es2019", module: "commonjs" } }).outputText;
  });
}

finish(id => new Thread(work, id), golden);
