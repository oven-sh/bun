import ts from "typescript";
import { isTraining, paths } from "./sources.js";

const options = {
  strict: true,
  declaration: true,
  types: ["node"],
  target: ts.ScriptTarget.ES2020,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
};
const host = ts.createCompilerHost(options);
host.getDefaultLibLocation = () => "node_modules/typescript/lib";
host.getDefaultLibFileName = () => "node_modules/typescript/lib/lib.esnext.full.d.ts";
const roots = isTraining
  ? paths("api", ".ts")
  : [...paths("node_modules/rxjs/src", ".ts"), ...paths("node_modules/zod/src", ".ts")];
const program = ts.createProgram(roots, options, host);
for (const { code, start } of ts.getPreEmitDiagnostics(program)) console.log(code, start);
program.emit(undefined, (path, text) => console.log(path, Bun.hash(text)));

// Keeps the program, as a watcher or a language server does.
console.log("waiting");
setInterval(() => program.getSourceFiles(), 1000);
