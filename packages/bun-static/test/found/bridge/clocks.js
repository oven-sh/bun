// An engine that starts late continues the program's clock.

import { runInThisContext } from "node:vm";

const AGE = 500;
while (performance.now() < AGE) Bun.sleepSync(10);
const start = performance.now();
const inEngine = text => runInThisContext(`() => ${text}${" ".repeat(process.argv.length)}`);

console.log(performance.measure("since", { start }).duration >= 0, performance.mark("now").startTime >= start);
// The origins may be one reading of the clock apart.
function agrees(text, scale) {
  const read = inEngine(text);
  const [before, time, after] = [performance.now(), Number(read()) * scale, performance.now()];
  console.log(text, before - 1 < time && time < after + 1);
}
agrees("performance.now()", 1);
agrees("performance.mark('other').startTime", 1);
agrees("process.uptime()", 1e3);
agrees("process.hrtime.bigint()", 1e-6);
agrees("Bun.nanoseconds()", 1e-6);
for (const origin of [performance.timeOrigin, inEngine("performance.timeOrigin")()]) {
  const [before, time, after] = [Date.now(), origin + performance.now(), Date.now()];
  console.log(before - AGE / 2 < time && time < after + AGE / 2);
}
