import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const files = [
  [
    "1 loops",
    "main.mjs",
    `let seen = 0, total = 0, closed = 0;
async function* numbers() {
  try {
    for (let at = 0; at < 60000; at++) yield at;
  } finally {
    closed++;
  }
}
async function* handed() {
  yield* numbers();
}
async function consume(source) {
  for await (const value of source) {
    seen++;
    total += value;
  }
}
const source = handed();
try {
  await Promise.all(Array.from({ length: 1 }, () => consume(source)));
} catch (error) {
  console.log(error.name);
}
console.log(seen, total, closed);
`,
  ],
  [
    "2 loops",
    "main.mjs",
    `let seen = 0, total = 0, closed = 0;
async function* numbers() {
  try {
    for (let at = 0; at < 60000; at++) yield at;
  } finally {
    closed++;
  }
}
async function* handed() {
  yield* numbers();
}
async function consume(source) {
  for await (const value of source) {
    seen++;
    total += value;
  }
}
const source = handed();
try {
  await Promise.all(Array.from({ length: 2 }, () => consume(source)));
} catch (error) {
  console.log(error.name);
}
console.log(seen, total, closed);
`,
  ],
  [
    "3 loops",
    "main.mjs",
    `let seen = 0, total = 0, closed = 0;
async function* numbers() {
  try {
    for (let at = 0; at < 60000; at++) yield at;
  } finally {
    closed++;
  }
}
async function* handed() {
  yield* numbers();
}
async function consume(source) {
  for await (const value of source) {
    seen++;
    total += value;
  }
}
const source = handed();
try {
  await Promise.all(Array.from({ length: 3 }, () => consume(source)));
} catch (error) {
  console.log(error.name);
}
console.log(seen, total, closed);
`,
  ],
  [
    "two generators around it",
    "main.mjs",
    `let seen = 0, total = 0, closed = 0;
async function* numbers() {
  try {
    for (let at = 0; at < 60000; at++) yield at;
  } finally {
    closed++;
  }
}
async function* middle() {
  yield* numbers();
}
async function* handed() {
  yield* middle();
}
async function consume(source) {
  for await (const value of source) {
    seen++;
    total += value;
  }
}
const source = handed();
try {
  await Promise.all(Array.from({ length: 2 }, () => consume(source)));
} catch (error) {
  console.log(error.name);
}
console.log(seen, total, closed);
`,
  ],
];

test.concurrent.each(files)("an async generator of several loops: %s", async (_, file, text) => {
  using dir = tempDir("aot-loops-that-share-an-async-generator", { [file]: text });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "--format=esm", file, "--outfile", "program"],
    directory,
    env,
  );
  expect(built).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), file], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  expect(plain).toMatchObject({ exitCode: 0 });
  expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
});
