// The ways by which code from the disk gets at a module, a variable or a timer.
const run = require(process.argv[2]);
const [os, crypto, timers] = [require("node:os"), require("node:crypto"), require("node:timers")];

const first = +setTimeout(console.log, 5, "static timer");
const early = [0, 1, 2].map(() => setTimeout(console.log, 1, "fired"));
run(`const [own, start, clear] = [+setTimeout(console.log, 1, "fired"), setTimeout, clearTimeout];
  globalThis.setTimeout = (...args) => (clear(own), start(...args));
  globalThis.clearTimeout = id => clear(+id)`);
setTimeout(() => first);
run("globalThis.left = 20; for (let n = 0; n < 20; n++) +setTimeout(() => left--)");
clearTimeout(+setTimeout(console.log, 1, "fired"));
(clearTimeout(early[0]), clearTimeout(+early[1]), clearTimeout(`${+early[2]}`));
run(`const [start, clear, numbers] = [setInterval, clearInterval, []];
  globalThis.setInterval = (...args) => "key " + numbers.push(+start(...args));
  globalThis.clearInterval = key => clear(numbers[key.slice(4) - 1])`);
clearInterval(setInterval(() => process.exit(1), 1));

run("given => void (given.hostname = () => 'passed')")(os);
console.log(os.hostname());
timers.change = run("(function () { this.mark = 'receiver' })");
console.log(timers.change(), timers.mark);

// The engine comes to watch these variables again.
const [nothing, change] = [run("() => {}"), run("(name, value) => void (globalThis[name] = value)")];
for (let round = 0; round < 3; round++) {
  for (let n = 0; n < 80; n++) globalThis["variable" + (n >> 1)] = n;
  for (let n = 0; n < 20_000; n++) nothing();
  console.log(change("variable5", round), globalThis.variable5, run("variable6 = 'set'"), globalThis.variable6);
}

setTimeout(async () => {
  const namespace = await import(run("'node:crypto'"));
  run("given => void (given.default.getFips = () => 'namespace')")(namespace);
  console.log(crypto.getFips(), run("left"));
}, 50);
