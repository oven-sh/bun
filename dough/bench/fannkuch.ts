import { measure } from "./harness.ts";

function fannkuch(n: Int<1, 16>): int {
  const p = new Uint8Array(16), q = new Uint8Array(16), left = new Uint8Array(16);
  for (let i = 0; i < n; i++) p[i] = left[i] = i;
  let sign = 1, most = 0, sum = 0;
  for (;;) {
    let first = p[0];
    if (first !== 0) {
      for (let i = 1; i < n; i++) q[i] = p[i];
      let flips = 1;
      for (; q[first] !== 0; flips++) {
        const next = q[first];
        q[first] = first;
        for (let i = 1, j = first - 1; i < j; i++, j--) {
          const t = q[i];
          q[i] = q[j];
          q[j] = t;
        }
        first = next;
      }
      sum += sign * flips;
      most = Math.max(most, flips);
    }
    if (sign === 1) {
      [p[0], p[1]] = [p[1], p[0]];
      sign = -1;
      continue;
    }
    [p[1], p[2]] = [p[2], p[1]];
    sign = 1;
    for (let i = 2; i < n; i++) {
      if (left[i] !== 0) {
        left[i]--;
        break;
      }
      if (i === n - 1) return 0 + sum * 100 + most;
      left[i] = i;
      const t = p[0];
      for (let j = 0; j <= i; j++) p[j] = p[j + 1];
      p[i + 1] = t;
    }
  }
}

measure(5, () => fannkuch(10));
