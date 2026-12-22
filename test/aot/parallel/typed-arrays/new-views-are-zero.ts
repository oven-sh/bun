// New views of every length up to 1,100 bytes are zero to the last byte.
function soil(most: number): number {
  let sum = 0;
  for (let n = 1; n <= most; n++) {
    const view = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      sum += view[k];
      view[k] = 255;
    }
  }
  return sum;
}
function words(most: number): number {
  let sum = 0;
  for (let n = 1; n <= most; n++) {
    const view = new Uint32Array(n);
    for (let k = 0; k < n; k++) {
      sum += view[k];
      view[k] = 0xffffffff;
    }
  }
  return sum;
}
function numbers(most: number): number {
  let sum = 0;
  for (let n = 1; n <= most; n++) {
    const view = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      if (!Object.is(view[k], 0)) sum++;
      view[k] = -1;
    }
  }
  return sum;
}
function fixed(rounds: number): number {
  let sum = 0;
  for (let r = 0; r < rounds; r++) {
    for (const view of [
      new Uint8Array(1),
      new Uint8Array(15),
      new Uint8Array(16),
      new Uint8Array(17),
      new Uint8Array(448),
      new Uint8Array(1000),
      new Uint16Array(512),
      new Int16Array(3),
      new Float32Array(5),
      new Float64Array(127),
      new Float64Array(128),
      new Float64Array(129),
    ]) {
      for (let k = 0; k < view.length; k++) {
        if (view[k] !== 0) sum++;
        view[k] = 119;
      }
    }
  }
  return sum;
}
function anyLength(lengths: any[], rounds: number): number {
  let sum = 0;
  for (let r = 0; r < rounds; r++) {
    const view = new Int32Array(lengths[r % lengths.length]);
    for (let k = 0; k < view.length; k++) {
      if (view[k] !== 0) sum++;
      view[k] = -1;
    }
    sum += view.length * 1000;
  }
  return sum;
}
const kept: Uint8Array[] = [];
for (let round = 0; round < 5; round++) {
  console.log(
    soil(1100),
    words(280),
    numbers(140),
    fixed(20),
    anyLength([1, 4, 5, 64, 250, 256, 257, "7", 2.5, undefined], 60),
  );
  for (let k = 0; k < 50; k++) kept.push(new Uint8Array(k * 21).fill(170));
}
let total = 0;
for (const view of kept) for (let k = 0; k < view.length; k++) total += view[k] === 170 ? 1 : 1000000;
console.log(total);
