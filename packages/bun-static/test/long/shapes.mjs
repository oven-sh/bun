// Many shared shapes, which a process with a limit on its addresses maps as they come.

const all = [];
for (let n = 0; n < 40000 + process.argv.length; n++) {
  const o = {};
  for (let digit = 0; digit < 8; digit++) o["abcdefgh"[digit] + "wxyz"[(n >> (2 * digit)) & 3]] = n;
  all.push(o);
}
console.log(all.reduce((sum, o) => sum + (o.aw ?? 0) + Object.keys(o).length, 0));
