import fs from "node:fs";
import ts from "typescript";
export default function () {
  const program = ts.createProgram(
    ["node_modules/typescript/lib/lib.es5.d.ts", "node_modules/typescript/lib/typescript.d.ts"],
    { noLib: true, types: [] },
  );
  console.log(
    program.getSemanticDiagnostics().length,
    ts.transpile(fs.readFileSync("src/js/node/net.ts", "utf8"), { target: 2 }).length,
  );
}
