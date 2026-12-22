const o0 = new Proxy(
  { v0: 0, inner: { q: 1 } },
  {
    get(target, key) {
      return key === "v0" ? 40 : target[key];
    },
  },
);
const o1 = { v1: 1, next: o0 };
const o2 = { v2: 2, next: o1 };
const o3 = { v3: 3, next: o2 };
const o4 = { v4: 4, next: o3 };
const o5 = { v5: 5, next: o4 };
const o6 = { v6: 6, next: o5 };
const o7 = { v7: 7, next: o6 };
const o8 = { v8: 8, next: o7 };
const o9 = { v9: 9, next: o8 };
const o10 = { v10: 10, next: o9 };
const o11 = { v11: 11, next: o10 };
const o12 = { v12: 12, next: o11 };
const o13 = { v13: 13, next: o12 };
const o14 = { v14: 14, next: o13 };
const o15 = { v15: 15, next: o14 };
const o16 = { v16: 16, next: o15 };
const o17 = { v17: 17, next: o16 };
const o18 = { v18: 18, next: o17 };
const o19 = { v19: 19, next: o18 };
const o20 = { v20: 20, next: o19 };
const o21 = { v21: 21, next: o20 };
const o22 = { v22: 22, next: o21 };
const o23 = { v23: 23, next: o22 };
const o24 = { v24: 24, next: o23 };
console.log(JSON.stringify(o24));
