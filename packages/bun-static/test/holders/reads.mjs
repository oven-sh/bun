// Only the engine still has a long text, which the program reads for each word. Prints the seconds that this takes.
const hold = new Function("text", "/* bun:jsc " + process.pid + " */ return { get text() { return text; } }");
const turn = () => new Promise(resolve => setImmediate(resolve));
const words = [];
let page;
setImmediate(() => (page = hold(("word" + process.argv.length + " ").repeat(1e6).slice(1))));
for (let round = 0; round < 10; round++) {
  await turn();
  for (let n = 0; n < 1e5; n++) words[n % 100] = "w" + n;
}
const start = process.cpuUsage();
for (let n = 0, at = 0; n < 20_000; n++) words[n % 100] = "w" + (at = page.text.indexOf(" ", at) + 1);
const { user, system } = process.cpuUsage(start);
console.log(words[99], (user + system) / 1e6);
