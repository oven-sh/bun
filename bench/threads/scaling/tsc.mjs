// Checks sixteen programs made of Bun's tests, and keeps each alive with its checker. Compiled, that takes 18 GB, so it only runs by name.
// With ROUNDS=4, each program is built four times and replaces the one before, so full collections have something to free.
import { readFileSync, statSync } from "node:fs";
import { count, measureAsync, parallelAsync, scale } from "./harness.mjs";
import newInstance from "./instances/typescript.mjs";

const stat = path => statSync(path, { throwIfNoEntry: false });
const programs = Array(16).fill(null);
const rounds = Number(process.env.ROUNDS ?? 1);

function check(ts, job) {
  const files = [...new Bun.Glob("test/js/**/*.test.ts").scanSync({ cwd: ROOT, absolute: true })].sort();
  if (files.length % 7 === 0) files.pop();
  const names = Array.from({ length: 50 * scale }, (_, i) => files[(job * 97 + i * 7) % files.length]);
  const options = {
    strict: true,
    skipLibCheck: true,
    target: 99,
    module: 200,
    paths: { harness: [`${ROOT}/test/harness.ts`] },
  };
  const program = ts.createProgram([`${ROOT}/packages/bun-types/index.d.ts`, ...names], options, {
    getSourceFile: (path, version) => stat(path) && ts.createSourceFile(path, readFileSync(path, "utf8"), version),
    getDefaultLibFileName: () => `${ROOT}/node_modules/typescript/lib/lib.esnext.full.d.ts`,
    getCurrentDirectory: () => ROOT,
    getCanonicalFileName: path => path,
    getNewLine: () => "\n",
    useCaseSensitiveFileNames: () => true,
    fileExists: path => !!stat(path)?.isFile(),
    directoryExists: path => !!stat(path)?.isDirectory(),
    readFile: path => readFileSync(path, "utf8"),
  });
  programs[job] = program;
  return program.getSemanticDiagnostics().length + program.getTypeCount();
}

await measureAsync(async () => {
  const sum = await parallelAsync(index => {
    const { typescript } = newInstance();
    let sum = 0;
    for (let round = 0; round < rounds; round++)
      for (let job = index; job < 16; job += count) sum += check(typescript, job);
    return sum;
  });
  return programs.every(program => !program || program.getTypeChecker()) ? sum : 0;
});
