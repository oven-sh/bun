// An editor session: open a project, edit a few files, ask about them, and then wait for the next keystroke.
import ts from "typescript";
import { digest, filesOf, packages, printDigest, read } from "./inputs.js";

const files = [...filesOf("rxjs/src", /\.ts$/), ...filesOf("zod/src/v4", /^(?!.*tests).*\.ts$/)];
const edits = new Map();
const service = ts.createLanguageService({
  getCompilationSettings: () => ({ strict: true, types: [], target: 9, module: 99, moduleResolution: 100 }),
  getScriptFileNames: () => files,
  getScriptVersion: file => String(edits.has(file)),
  getScriptSnapshot: file => ts.ScriptSnapshot.fromString(read(file) + (edits.get(file) ?? "")),
  getCurrentDirectory: () => packages,
  getDefaultLibFileName: () => `${packages}/typescript/lib/lib.es2022.full.d.ts`,
  fileExists: ts.sys.fileExists,
  readFile: ts.sys.readFile,
});
for (const file of files.filter(file => /\/(Observable|Subject|ajax|api|schemas)\.ts$/.test(file))) {
  edits.set(file, "\nconst edited: string = 1;\n");
  for (const { code, start } of service.getSemanticDiagnostics(file)) digest(`${code}:${start}`);
  digest(String(service.getCompletionsAtPosition(file, read(file).length, {})?.entries.length));
  await new Promise(setImmediate);
}
printDigest();
setInterval(() => {}, 500);
process.on("SIGUSR2", () => {
  const file = `${packages}/rxjs/src/internal/Subscriber.ts`;
  edits.set(file, "\nconst edited: string = 2;\n");
  for (const { code, start } of service.getSemanticDiagnostics(file)) digest(`${code}:${start}`);
  printDigest();
});
