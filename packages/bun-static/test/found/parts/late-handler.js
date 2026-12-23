// The inlined generator resumes in the middle of its loop, and only a later block leads to the inner handler.
function run(a, b, text) {
  for (const x of (function* (a, b) {
    let [low, sum] = [a & 255, text.length];
    const odd = [1, 1n];
    for (let round = 0; round < 3; round++) {
      for (let n = 0; n < 4; n++) ((sum ^= n), (low ^= b));
      try {
        try {
          if (low < sum) yield low;
          b ^= odd[b === a ? 1 : 0];
        } catch {}
        sum ^= odd[round === 1 ? 1 : 0];
      } catch {}
    }
    console.log(b, low, sum);
  })(a, b))
    console.log(x);
}
for (let n = 0; n < 8; n++) run(n, process.argv.length, "four");
