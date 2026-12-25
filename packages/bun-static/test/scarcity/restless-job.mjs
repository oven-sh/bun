// Its loop never waits.
import { readFile } from "node:fs/promises";
import { drop, fill, work } from "./dropped.mjs";

function spin() {
  if (process.argv[2] !== "short") work();
  if (process.argv[2] === "tasks") readFile(process.argv[3]).then(spin);
  else setImmediate(spin);
}
function step() {
  if (fill() < 130) return void setImmediate(step);
  console.log(drop());
  spin();
}
setImmediate(step);
