let total = 0n;
for (let n = 0; n < 3000; n++) {
  const C = n % 2 ? BigInt64Array : BigUint64Array;
  const view = new C(16).fill(BigInt(n));
  view.set(new C([1n, 2n]), 4);
  const part = new C(view.buffer, view.byteOffset + 8, 4);
  for (const x of view.subarray(2, 6)) total += x;
  total +=
    part
      .slice()
      .sort()
      .map(x => x + 1n)
      .reduce((x, y) => x + y) + BigInt(view.indexOf(2n) + part.byteLength);
}
console.log(total);
