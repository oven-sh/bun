// default, open, parts
// That one length was meant as room says little about the next ones.
const length = 17e6 * process.argv.length;
const room = [];
room.length = length;
room.fill(1, 3);
const before = process.memoryUsage().rss;
const pages = Array.from({ length: 200 }, (_, n) => [0.5, n]);
for (const page of pages) page.length = length;
if (process.memoryUsage().rss - before > 2 ** 29) console.log("the holes take room");
console.log(room[9] === 1 && pages.every((page, n) => page[1] === n && page.length === length) ? "done" : "differs");
