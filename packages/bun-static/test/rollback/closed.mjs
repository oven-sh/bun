// As tables.mjs, with built-ins in place of a script.
import { performance } from "node:perf_hooks";
import { attempt, leave, release } from "./room.mjs";

const kept = new URLPattern().exec("http://localhost/").inputs;
const call = performance.timerify((f, ...all) => f(...all));
const [count, make] = [(...all) => all.length, () => ({})];
const objects = Array.from({ length: 270_000 }, (_, n) => ({ n }));
kept.push(count, make);

let next = 0;
while (next < 260_000) kept.push(objects[next++]);
leave(3);
attempt("fill", () => {
  for (; next < objects.length; next++) kept.push(objects[next]);
});
attempt("next call", () => call(count, 1, 2));
attempt("result", () => call(make));
attempt("next call", () => call(count, 1));
release();
attempt("result", () => typeof call(make));
attempt("kept", () => kept.length === next + 3 && kept[next + 2] === objects[next - 1]);
