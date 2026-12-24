// default, open, parts
const pages = [];
for (let n = 0; n < 200; n++) {
  const page = [0.5, n];
  page.length = parseInt("5000000" + process.argv.length);
  pages.push(page);
}
if (process.memoryUsage().rss > 2 ** 30) console.log("the holes take room");
for (let round = 0; round < 20; round++) {
  const room = [];
  room.length = parseInt("3400000" + process.argv.length);
  for (let n = 0; n < room.length; n++) room[n] = n;
  if (room[1] + room[9000] + room[4e6] !== 4009001) console.log("lost an element");
}
const shorter = Array.from({ length: 2000 }, () => [0.5]);
for (const page of shorter) page.length = parseInt("100000" + process.argv.length);
if (shorter.some(page => page.length !== 1000002)) console.log("another length");
console.log(pages.every((page, n) => page[1] === n && page.length === 50000002 && !(2 in page)) ? "done" : "differs");
