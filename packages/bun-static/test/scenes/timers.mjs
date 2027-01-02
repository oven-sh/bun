// Timers whose private fields are set at random: when they are made, in their callbacks, and later.
import { numbersFrom } from "./random.mjs";

const [engineAt, below] = [process.argv[2], numbersFrom(0)];
let sink;
const show = x => (sink ??= new Function("x", "/* bun:jsc */"))(x);
if (engineAt === "first") show();
let isLate = false;
const set = (key, value) => scene => (scene.timer[key] = value);
const steps = {
  clear: scene => clearTimeout(scene.timer),
  refresh: scene => scene.timer.refresh(),
  refreshToo: scene => scene.timer.refresh(),
  unref: scene => scene.timer.unref(),
  ref: scene => scene.timer.ref(),
  number: scene => (scene.number = +scene.timer),
  clearNumber: scene => clearTimeout(scene.number),
  clearAsImmediate: scene => clearImmediate(+scene.timer),
  noCallback: set("_onTimeout", null),
  sameCallback: scene => (scene.timer._onTimeout = scene.callback),
  otherCallback: scene => (scene.timer._onTimeout = (...args) => scene.callback("other", ...args)),
  past: set("_idleStart", -2e6),
  future: set("_idleStart", 2 ** 41),
  show: scene => (engineAt === "first" || (engineAt === "later" && isLate)) && show(scene.timer),
};
for (const value of [-1, 1, 1e6, "x", -5]) steps[`timeout=${value}`] = set("_idleTimeout", value);
for (const value of [null, 2, true, -1, undefined, 1e6]) steps[`repeat=${value}`] = set("_repeat", value);
const names = Object.keys(steps);
const someSteps = () => Array.from({ length: below(4) }, () => names[below(names.length)]);
function act(scene, list) {
  for (const name of list) steps[name](scene);
  const { timer, callback, log } = scene;
  log.push(list, [timer.hasRef(), timer._destroyed, timer._idleTimeout, timer._repeat, timer._onTimeout === callback]);
}
const scenes = Array.from({ length: 500 }, () => {
  const [start, inCallbacks] = [below(2) ? setInterval : setTimeout, [someSteps(), someSteps()]];
  let calls = 0;
  function callback(...args) {
    scene.log.push(`called(${args})`);
    if (calls < 2) act(scene, inCallbacks[calls]);
    if (++calls % 4 === 0) ((scene.timer._repeat = null), clearTimeout(scene.timer));
  }
  const scene = { log: [start.name], callback, timer: start(callback, 1, ...[7, 8].slice(below(3))) };
  return (act(scene, below(2) ? [] : someSteps()), scene);
});
for (let round = 0; round < 3; round++) {
  for (let n = 0; n < 20; n++) await new Promise(resolve => setTimeout(resolve, 4));
  isLate = true;
  for (const scene of scenes) act(scene, someSteps());
}
for (const { log } of scenes) console.log(log.join(" "));
process.exit();
