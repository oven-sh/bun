"use strict";
// Rounds out of a grid: what a turn reads, what it stores and where, which words go round, the number of turns, words joined behind them. Each round is a function of its own.
const box = { x: 0 };
const rounds = [
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a * 5 + w[i]) ^ b;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a ^ b) + w[i] + i;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a + (b >>> 1) + w[i]) >>> 0;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i] + b) | 0;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a * 5 + w[i]) ^ b;
      w[i] = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a ^ b) + w[i] + i;
      w[i] = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a + (b >>> 1) + w[i]) >>> 0;
      w[i] = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i] + b) | 0;
      w[i] = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a * 5 + w[i]) ^ b;
      out[i] = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a ^ b) + w[i] + i;
      out[i] = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a + (b >>> 1) + w[i]) >>> 0;
      out[i] = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i] + b) | 0;
      out[i] = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a * 5 + w[i]) ^ b;
      w[i + 2] = a;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a ^ b) + w[i] + i;
      w[i + 2] = a;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a + (b >>> 1) + w[i]) >>> 0;
      w[i + 2] = a;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i] + b) | 0;
      w[i + 2] = a;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a * 5 + w[i]) ^ b;
      box.x = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a ^ b) + w[i] + i;
      box.x = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a + (b >>> 1) + w[i]) >>> 0;
      box.x = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i] + b) | 0;
      box.x = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a * 5 + w[i + 1]) ^ b;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a ^ b) + w[i + 1] + i;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a + (b >>> 1) + w[i + 1]) >>> 0;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i + 1] + b) | 0;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a * 5 + w[i + 1]) ^ b;
      w[i] = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a ^ b) + w[i + 1] + i;
      w[i] = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a + (b >>> 1) + w[i + 1]) >>> 0;
      w[i] = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i + 1] + b) | 0;
      w[i] = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a * 5 + w[i + 1]) ^ b;
      out[i] = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a ^ b) + w[i + 1] + i;
      out[i] = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a + (b >>> 1) + w[i + 1]) >>> 0;
      out[i] = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i + 1] + b) | 0;
      out[i] = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a * 5 + w[i + 1]) ^ b;
      w[i + 2] = a;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a ^ b) + w[i + 1] + i;
      w[i + 2] = a;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a + (b >>> 1) + w[i + 1]) >>> 0;
      w[i + 2] = a;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i + 1] + b) | 0;
      w[i + 2] = a;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a * 5 + w[i + 1]) ^ b;
      box.x = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a ^ b) + w[i + 1] + i;
      box.x = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a + (b >>> 1) + w[i + 1]) >>> 0;
      box.x = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i + 1] + b) | 0;
      box.x = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a * 5 + w[i & 3]) ^ b;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a ^ b) + w[i & 3] + i;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a + (b >>> 1) + w[i & 3]) >>> 0;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i & 3] + b) | 0;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a * 5 + w[i & 3]) ^ b;
      w[i] = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a ^ b) + w[i & 3] + i;
      w[i] = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a + (b >>> 1) + w[i & 3]) >>> 0;
      w[i] = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i & 3] + b) | 0;
      w[i] = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a * 5 + w[i & 3]) ^ b;
      out[i] = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a ^ b) + w[i & 3] + i;
      out[i] = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a + (b >>> 1) + w[i & 3]) >>> 0;
      out[i] = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i & 3] + b) | 0;
      out[i] = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a * 5 + w[i & 3]) ^ b;
      w[i + 2] = a;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a ^ b) + w[i & 3] + i;
      w[i + 2] = a;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a + (b >>> 1) + w[i & 3]) >>> 0;
      w[i + 2] = a;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i & 3] + b) | 0;
      w[i + 2] = a;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a * 5 + w[i & 3]) ^ b;
      box.x = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a ^ b) + w[i & 3] + i;
      box.x = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a + (b >>> 1) + w[i & 3]) >>> 0;
      box.x = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (((a << 3) | (a >>> 29)) + w[i & 3] + b) | 0;
      box.x = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a * 5 + (w[i] ^ w[i >> 1])) ^ b;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a ^ b) + (w[i] ^ w[i >> 1]) + i;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a + (b >>> 1) + (w[i] ^ w[i >> 1])) >>> 0;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (((a << 3) | (a >>> 29)) + (w[i] ^ w[i >> 1]) + b) | 0;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a * 5 + (w[i] ^ w[i >> 1])) ^ b;
      w[i] = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a ^ b) + (w[i] ^ w[i >> 1]) + i;
      w[i] = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a + (b >>> 1) + (w[i] ^ w[i >> 1])) >>> 0;
      w[i] = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (((a << 3) | (a >>> 29)) + (w[i] ^ w[i >> 1]) + b) | 0;
      w[i] = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a * 5 + (w[i] ^ w[i >> 1])) ^ b;
      out[i] = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a ^ b) + (w[i] ^ w[i >> 1]) + i;
      out[i] = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a + (b >>> 1) + (w[i] ^ w[i >> 1])) >>> 0;
      out[i] = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (((a << 3) | (a >>> 29)) + (w[i] ^ w[i >> 1]) + b) | 0;
      out[i] = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a * 5 + (w[i] ^ w[i >> 1])) ^ b;
      w[i + 2] = a;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a ^ b) + (w[i] ^ w[i >> 1]) + i;
      w[i + 2] = a;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a + (b >>> 1) + (w[i] ^ w[i >> 1])) >>> 0;
      w[i + 2] = a;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (((a << 3) | (a >>> 29)) + (w[i] ^ w[i >> 1]) + b) | 0;
      w[i + 2] = a;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a * 5 + (w[i] ^ w[i >> 1])) ^ b;
      box.x = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a ^ b) + (w[i] ^ w[i >> 1]) + i;
      box.x = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a + (b >>> 1) + (w[i] ^ w[i >> 1])) >>> 0;
      box.x = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (((a << 3) | (a >>> 29)) + (w[i] ^ w[i >> 1]) + b) | 0;
      box.x = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a * 5 + i) ^ b;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a ^ b) + i + i;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a + (b >>> 1) + i) >>> 0;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (((a << 3) | (a >>> 29)) + i + b) | 0;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a * 5 + i) ^ b;
      w[i] = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a ^ b) + i + i;
      w[i] = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a + (b >>> 1) + i) >>> 0;
      w[i] = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (((a << 3) | (a >>> 29)) + i + b) | 0;
      w[i] = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a * 5 + i) ^ b;
      out[i] = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a ^ b) + i + i;
      out[i] = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a + (b >>> 1) + i) >>> 0;
      out[i] = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (((a << 3) | (a >>> 29)) + i + b) | 0;
      out[i] = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a * 5 + i) ^ b;
      w[i + 2] = a;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a ^ b) + i + i;
      w[i + 2] = a;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (a + (b >>> 1) + i) >>> 0;
      w[i + 2] = a;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (((a << 3) | (a >>> 29)) + i + b) | 0;
      w[i + 2] = a;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 17; i++) {
      const t = (a * 5 + i) ^ b;
      box.x = t;
      a = b;
      b = t;
    }
    return [a ^ b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 5; i++) {
      const t = (a ^ b) + i + i;
      box.x = t;
      a = c;
      c = b;
      b = t;
    }
    return [a + b + c, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 1; i++) {
      const t = (a + (b >>> 1) + i) >>> 0;
      box.x = t;
      const s = a;
      a = b ^ t;
      b = s;
    }
    return [a - b, a | 0].join(":");
  },
  function (w, out, a, b, c) {
    for (let i = 0; i < 16; i++) {
      const t = (((a << 3) | (a >>> 29)) + i + b) | 0;
      box.x = t;
      b = (t + a) | 0;
    }
    return [b, a | 0].join(":");
  },
];
const blocks = [
  () => Array.from({ length: 20 }, (_, i) => (i * 1234567) | 0),
  () => [],
  () => [1.5, 2, -3, 4294967295, 2 ** 40],
  () => new Uint32Array(20).fill(0xdeadbeef),
  () => new Int8Array(6).fill(-3),
  () => [1, , "x", null, {}, 5],
  () => Object.freeze([1, 2, 3, 4, 5, 6]),
];
const starts = [
  [1, 2, 3],
  [-1, 2147483647, 4294967295],
  [0.5, NaN, undefined],
  ["7", null, -0],
];
const digest = text => {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return h;
};
rounds.forEach((round, n) => {
  let said = "";
  for (const make of blocks)
    for (const [a, b, c] of starts) {
      for (const shared of [false, true]) {
        const w = make(),
          out = shared ? w : [];
        let r;
        try {
          r = round(w, out, a, b, c);
        } catch (e) {
          r = e.constructor.name;
        }
        said +=
          r +
          " " +
          Array.from(out)
            .slice(0, 4)
            .map(x => (typeof x === "object" ? "o" : String(x)))
            .join() +
          " " +
          out.length +
          ";";
      }
    }
  console.log(n, digest(said), said.length, said.slice(0, 60));
});
console.log(box.x);
