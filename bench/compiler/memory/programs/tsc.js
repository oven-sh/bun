import ts from "typescript";
import { digest, filesOf, packages, printDigest } from "./inputs.js";

const options = {
  strict: true,
  declaration: true,
  types: [],
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
};
const host = ts.createCompilerHost(options);
host.getDefaultLibLocation = () => `${packages}/typescript/lib`;
host.getDefaultLibFileName = () => `${packages}/typescript/lib/lib.es2022.full.d.ts`;
const files = [...filesOf("rxjs/src", /\.ts$/), ...filesOf("zod/src", /^(?!.*(tests|benchmarks)).*\.ts$/)];
const program = ts.createProgram(files, options, host);
for (const { code, start } of ts.getPreEmitDiagnostics(program)) digest(`${code}:${start}`);
program.emit(undefined, (_, text) => digest(text));
printDigest();
