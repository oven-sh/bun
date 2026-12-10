import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const programs: Record<string, string> = {
  "a list of known length":
    "function pair(n) {\n  return ['low' + n, 'high' + n, 'other', 'last'];\n}\nfunction fill(low, high, key) {\n  for (let turn = 0; turn < 2; turn++) [low[key], high[key]] = pair(turn);\n  return JSON.stringify([low, high]);\n}\nglobalThis.fill = fill;\nfor (const key of [\"left\", \"right\"]) console.log(fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\nfor (const key of JSON.parse('[\"left\",\"right\",\"middle\"]')) console.log(globalThis.fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\n",
  "a list of unknown length":
    "const all = ['a', 'b', 'c', 'd'];\nfunction fill(low, high, key) {\n  for (let turn = 0; turn < 2; turn++) [low[key], high[key]] = all.slice(turn);\n  return JSON.stringify([low, high]);\n}\nglobalThis.fill = fill;\nfor (const key of [\"left\", \"right\"]) console.log(fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\nfor (const key of JSON.parse('[\"left\",\"right\",\"middle\"]')) console.log(globalThis.fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\n",
  "a text that is split":
    'function fill(low, high, key) {\n  for (let turn = 0; turn < 2; turn++) [low[key], high[key]] = (\'a,b,c\' + turn).split(\',\');\n  return JSON.stringify([low, high]);\n}\nglobalThis.fill = fill;\nfor (const key of ["left", "right"]) console.log(fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\nfor (const key of JSON.parse(\'["left","right","middle"]\')) console.log(globalThis.fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\n',
  "the letters of a text":
    'function fill(low, high, key) {\n  for (let turn = 0; turn < 2; turn++) [low[key], high[key]] = \'ab\' + turn;\n  return JSON.stringify([low, high]);\n}\nglobalThis.fill = fill;\nfor (const key of ["left", "right"]) console.log(fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\nfor (const key of JSON.parse(\'["left","right","middle"]\')) console.log(globalThis.fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\n',
  "a Set":
    'function fill(low, high, key) {\n  for (let turn = 0; turn < 2; turn++) [low[key], high[key]] = new Set([\'a\' + turn, \'b\']);\n  return JSON.stringify([low, high]);\n}\nglobalThis.fill = fill;\nfor (const key of ["left", "right"]) console.log(fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\nfor (const key of JSON.parse(\'["left","right","middle"]\')) console.log(globalThis.fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\n',
  "a hole":
    "function pair(n) {\n  return ['low' + n, 'high' + n, 'other', 'last'];\n}\nfunction fill(low, high, key) {\n  for (let turn = 0; turn < 2; turn++) [low[key], , high[key]] = pair(turn);\n  return JSON.stringify([low, high]);\n}\nglobalThis.fill = fill;\nfor (const key of [\"left\", \"right\"]) console.log(fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\nfor (const key of JSON.parse('[\"left\",\"right\",\"middle\"]')) console.log(globalThis.fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\n",
  "a rest":
    "function pair(n) {\n  return ['low' + n, 'high' + n, 'other', 'last'];\n}\nfunction fill(low, high, key) {\n  let rest;\n  for (let turn = 0; turn < 2; turn++) [low[key], high[key], ...rest] = pair(turn);\n  return JSON.stringify([low, high]);\n}\nglobalThis.fill = fill;\nfor (const key of [\"left\", \"right\"]) console.log(fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\nfor (const key of JSON.parse('[\"left\",\"right\",\"middle\"]')) console.log(globalThis.fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\n",
  "a default":
    'function some(n) {\n  return [n, undefined, \'c\'];\n}\nfunction fill(low, high, key) {\n  for (let turn = 0; turn < 2; turn++) [low[key] = \'d\', high[key]] = some(turn);\n  return JSON.stringify([low, high]);\n}\nglobalThis.fill = fill;\nfor (const key of ["left", "right"]) console.log(fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\nfor (const key of JSON.parse(\'["left","right","middle"]\')) console.log(globalThis.fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\n',
  "a pattern in a pattern":
    "function some(n) {\n  return ['a' + n, 'b', ['c', 'd']];\n}\nfunction fill(low, high, key) {\n  let inner;\n  for (let turn = 0; turn < 2; turn++) [low[key], high[key], [inner]] = some(turn);\n  return JSON.stringify([low, high]);\n}\nglobalThis.fill = fill;\nfor (const key of [\"left\", \"right\"]) console.log(fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\nfor (const key of JSON.parse('[\"left\",\"right\",\"middle\"]')) console.log(globalThis.fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\n",
  "a while loop":
    "function pair(n) {\n  return ['low' + n, 'high' + n, 'other', 'last'];\n}\nfunction fill(low, high, key) {\n  let turn = 0;\n  while (turn < 2) {\n    [low[key], high[key]] = pair(turn);\n    turn++;\n  }\n  return JSON.stringify([low, high]);\n}\nglobalThis.fill = fill;\nfor (const key of [\"left\", \"right\"]) console.log(fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\nfor (const key of JSON.parse('[\"left\",\"right\",\"middle\"]')) console.log(globalThis.fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\n",
  "the head of a loop":
    "function pair(n) {\n  return ['low' + n, 'high' + n, 'other', 'last'];\n}\nfunction fill(low, high, key) {\n  for ([low[key], high[key]] of [pair(0), pair(1)]);\n  return JSON.stringify([low, high]);\n}\nglobalThis.fill = fill;\nfor (const key of [\"left\", \"right\"]) console.log(fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\nfor (const key of JSON.parse('[\"left\",\"right\",\"middle\"]')) console.log(globalThis.fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\n",
  "fields of this":
    "function pair(n) {\n  return ['low' + n, 'high' + n, 'other', 'last'];\n}\nclass Box {\n  low = { left: 0, right: 0 };\n  high = { left: 0, right: 0 };\n  fill(key) {\n    for (let turn = 0; turn < 2; turn++) [this.low[key], this.high[key]] = pair(turn);\n    return JSON.stringify(this);\n  }\n}\nglobalThis.Box = Box;\nfor (const key of ['left', 'right']) console.log(new Box().fill(key));\nfor (const key of JSON.parse('[\"left\",\"right\",\"middle\"]')) console.log(new globalThis.Box().fill(key));\n",
  "what a generator is sent":
    "function* fill(low, high, key) {\n  for (let turn = 0; turn < 2; turn++) [low[key], high[key]] = yield turn;\n  return JSON.stringify([low, high]);\n}\nglobalThis.fill = fill;\nfor (const key of ['left', 'right']) {\n  const steps = fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key);\n  steps.next();\n  steps.next(['a', 'b']);\n  console.log(steps.next(['c', 'd']).value);\n}\n",
  "keys from products":
    'function pair(n) {\n  return [\'first\' + n, \'second\', \'third\'];\n}\nfunction fill(points) {\n  const table = {};\n  for (const point of points) {\n    [table[point.a * point.b], table[point.b * point.c + 1]] = pair(\'-\');\n    point.done = true;\n  }\n  return JSON.stringify([table, points]);\n}\nconsole.log(fill(JSON.parse(\'[{"a":1,"b":2,"c":3},{"a":2,"b":3,"c":4}]\')));\n',
  "three targets":
    "function pair(n) {\n  return ['low' + n, 'high' + n, 'other', 'last'];\n}\nfunction fill(low, high, key) {\n  const rest = {};\n  for (let turn = 0; turn < 2; turn++) [low[key], high[key], rest[key]] = pair(turn);\n  low.rest = rest;\n  return JSON.stringify([low, high]);\n}\nglobalThis.fill = fill;\nfor (const key of [\"left\", \"right\"]) console.log(fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\nfor (const key of JSON.parse('[\"left\",\"right\",\"middle\"]')) console.log(globalThis.fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\n",
  "a target in an object":
    'function some(n) {\n  return [{ x: \'x\' + n }, \'b\' + n, \'c\'];\n}\nfunction fill(low, high, key) {\n  for (let turn = 0; turn < 2; turn++) [{ x: low[key] }, high[key]] = some(turn);\n  return JSON.stringify([low, high]);\n}\nglobalThis.fill = fill;\nfor (const key of ["left", "right"]) console.log(fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\nfor (const key of JSON.parse(\'["left","right","middle"]\')) console.log(globalThis.fill({ left: 0, right: 0 }, { left: 0, right: 0 }, key));\n',
  "a method of super without its receiver, which may change":
    "function pair(n) {\n  return ['a' + n, 'b' + n, 'c' + n];\n}\nclass First {\n  join(x, y) {\n    return 'first' + x + y;\n  }\n}\nclass Second extends First {\n  join(x, y) {\n    return 'second' + x + y;\n  }\n}\nclass Third extends Second {\n  apart(turn) {\n    const join = super.join;\n    return (0, super.join)(((x, [y, z]) => x + y + z)(turn, pair(turn))) + join(((x, [y, z]) => x + y + z)(turn, pair(turn)));\n  }\n}\nif (JSON.parse('0')) First.prototype.join = () => 'changed';\nglobalThis.third = new Third();\nfor (const turn of [1, 3]) console.log(third.apart(turn));\nconsole.log(globalThis.third.apart(5));\n",
  "a method of super without its receiver, which is replaced":
    "function pair(n) {\n  return ['a' + n, 'b' + n, 'c' + n];\n}\nclass First {\n  join(x, y) {\n    return 'first' + x + y;\n  }\n}\nclass Second extends First {\n  join(x, y) {\n    return 'second' + x + y;\n  }\n}\nclass Third extends Second {\n  apart(turn) {\n    const join = super.join;\n    return (0, super.join)(((x, [y, z]) => x + y + z)(turn, pair(turn))) + join(((x, [y, z]) => x + y + z)(turn, pair(turn)));\n  }\n}\nconst kept = First.prototype.join;\nFirst.prototype.join = function (x, y) {\n  return 'changed' + kept.call(this, x, y);\n};\nglobalThis.third = new Third();\nfor (const turn of [1, 3]) console.log(third.apart(turn));\nconsole.log(globalThis.third.apart(5));\n",
};

test.concurrent.each(Object.keys(programs))("a step of an array pattern is taken once: %s", async name => {
  using dir = tempDir("aot-steps-of-array-patterns", { "program.js": programs[name] });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "program.js", "--outfile", "program"],
    directory,
    env,
  );
  expect(built).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "program.js"], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  expect(plain).toMatchObject({ exitCode: 0 });
  expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
});
