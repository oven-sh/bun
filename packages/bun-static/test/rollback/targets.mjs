// The engine's stack overflows at each step of a target's move.
import vm from "node:vm";
import { casesFor, casesOfSystemFor } from "./listeners.mjs";

const engine = vm.runInThisContext(`/* bun:jsc */ ({
  take() {},
  fire: target => target.dispatchEvent(new Event("a")),
  abort: controller => controller.abort(1),
  aborterOf: controller => () => controller.abort(1),
  callAtDistance(f, distance) {
    (function descend() {
      try { descend(); } catch {}
      if (!distance--) f();
    })();
  },
})`);
const keeper = setInterval(() => {}, 1000);
async function hear(make, pass) {
  const heard = [];
  const finish = make(pass, heard);
  const { promise, resolve } = Promise.withResolvers();
  const timer = setTimeout(resolve, 5000);
  await Promise.race([finish(), promise]);
  return (clearTimeout(timer), heard.join());
}
for (const [name, make] of Object.entries((process.argv[2] === "system" ? casesOfSystemFor : casesFor)(engine))) {
  const expected = await hear(make, () => {});
  let [cuts, passes, heard] = [0, 0, await hear(make, engine.take)];
  for (let distance = 0; passes < 3 && heard === expected; distance++)
    heard = await hear(make, target =>
      engine.callAtDistance(() => {
        try {
          (engine.take(target), passes++);
        } catch {
          cuts++;
        }
      }, distance),
    );
  console.log(name, cuts > 0, heard === expected || `${heard} instead of ${expected}`);
}
clearInterval(keeper);
