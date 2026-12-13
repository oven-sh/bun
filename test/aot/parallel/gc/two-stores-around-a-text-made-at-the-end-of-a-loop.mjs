// An old object takes two values around a text that is made where a loop ends, and keeps the first.
class Cursor {
  token = null;
  rest = "";
  steps = 0;
}
function advance(c, id, rest) {
  c.steps++;
  for (;;) {
    if (!rest.startsWith(" ")) {
      c.token = { id };
      break;
    }
    rest = rest.slice(1);
    if (rest.length === 0) break;
  }
  c.rest = rest;
}
const all = Array.from({ length: 200000 }, () => new Cursor());
const text = "  " + "abcdefghijklmnopqrstuvwxyz".repeat(process.argv.length);
for (let round = 0; round < 200; round++) {
  for (let i = 0; i < all.length; i++) advance(all[i], i, text);
  for (let i = 0; i < all.length; i++)
    if (all[i].token.id !== i) {
      console.log("all[" + i + "].token.id is", all[i].token.id);
      process.exit(1);
    }
}
console.log("ok");
