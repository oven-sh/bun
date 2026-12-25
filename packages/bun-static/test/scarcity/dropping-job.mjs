// It needs no engine.
import { drop, fill, work } from "./dropped.mjs";

function step() {
  if (fill() < 130) return void setTimeout(step, 1);
  console.log(drop());
  setInterval(work, +process.argv[2]);
}
setTimeout(step, 1);
