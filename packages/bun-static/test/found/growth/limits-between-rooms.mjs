// default, parts
// Lengths that are meant as room and as a limit take turns.
const length = 17e6 * process.argv.length;
const pages = [];
for (let n = 0; n < 16; n++) {
  const room = [];
  room.length = length;
  const page = [room.fill(0.5, 3)[9], n];
  page.length = length;
  page[length / 2] = n;
  pages.push(page);
}
console.log(pages.every((page, n) => page[length / 2] === n && page.length === length) ? "done" : "differs");
