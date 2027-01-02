// It is built with few ids, which start over while the engine has some of the first.
const list = new FormData().getAll(process.argv[0]);
const [first, symbol] = [{ name: "first" }, Symbol("first")];
list.push(first, symbol);
for (let n = 0; n < 200000; n++) (list.push({ name: "other" }), list.pop());
console.log(list[0] === first, list[0].name, list[1] === symbol);

let isDone = false;
const interval = setInterval(() => isDone && (clearInterval(interval), console.log("the interval has gone on")), 1);
list.push(interval);
for (let n = 0; n < 70000; n++) clearImmediate(setImmediate(() => {}));
setTimeout(() => process.exit(1), 60000).unref();
isDone = true;
