// The same lines; some rows are views, one is a text, one is missing: each inner loop asks its own row in front.
class Cloth {
  constructor(threads) {
    this.wide = threads.length;
    this.threads = threads;
  }
  seams() {
    const { wide, threads } = this;
    let worth = 0;
    const walked = stitch => {
      let from = 0;
      for (let at = 1; at <= wide; at++) {
        if (at < wide && stitch(at) === stitch(from)) continue;
        if (at - from > 2) worth += at - from;
        from = at;
      }
    };
    for (let row = 0; row < wide; row++) {
      walked(at => threads[row][at]);
      walked(at => threads[at][row]);
    }
    return worth;
  }
}
const rows = JSON.parse("[[1,1,1,1,0,0],[0,1,1,1,1,0],[0,0,0,0,1,1],[1,0,1,0,1,0],[1,1,1,1,1,1],[0,0,0,1,1,1]]");
const mixed = rows.map((row, r) =>
  r === 1 ? Uint8Array.from(row) : r === 3 ? row.join("") : r === 4 ? Float64Array.from(row) : row,
);
console.log(new Cloth(mixed).seams());
mixed[2] = undefined;
try {
  console.log(new Cloth(mixed).seams());
} catch (error) {
  console.log(error instanceof TypeError);
}
