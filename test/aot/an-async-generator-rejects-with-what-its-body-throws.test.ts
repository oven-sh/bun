import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

// What throw(), next() and return() of an async generator reject with is what its body throws, not only what is sent into it.
const program = `async function* rethrows() {
  try {
    yield 1;
  } catch {
    throw "thrown by the body";
  }
}

async function* delegates() {
  yield* {
    [Symbol.iterator]: () => ({
      next: () => ({ value: 1, done: false }),
      throw() {
        throw "thrown by the iterator";
      },
    }),
  };
}

async function* throwsBehind() {
  yield 1;
  throw "thrown behind the yield";
}

async function* throwsAtReturn() {
  try {
    yield 1;
  } finally {
    throw "thrown by finally";
  }
}

const show = (name, promise) =>
  promise.then(
    step => console.log(name, "resolved", step),
    reason => console.log(name, typeof reason, String(reason)),
  );

let generator = rethrows();
await generator.next();
await generator.throw().then(
  () => console.log("resolved"),
  reason => console.log("throw()", typeof reason, reason),
);
generator = rethrows();
await generator.next();
await generator.throw(7).then(undefined, reason => console.log("throw(7)", typeof reason, reason));
generator = rethrows();
await generator.next();
await generator.throw(new Error("sent")).catch(reason => console.log("catch", typeof reason, reason));
generator = rethrows();
await show("thrown at the start", generator.throw("sent"));

generator = delegates();
await generator.next();
await generator.throw().then(undefined, reason => console.log("delegates", typeof reason, reason));

generator = throwsBehind();
await generator.next();
await generator.next().then(undefined, reason => console.log("next()", typeof reason, reason));

generator = throwsAtReturn();
await generator.next();
await generator.return(1).then(undefined, reason => console.log("return(1)", typeof reason, reason));
`;

test("a compiled async generator rejects with what its body throws", async () => {
  using dir = tempDir("async-generator-rejects", { "main.mjs": program });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile", "program"],
    directory,
    env,
  );
  expect(built).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "main.mjs"], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  expect(plain).toMatchObject({ exitCode: 0 });
  expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
});
