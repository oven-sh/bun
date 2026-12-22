const out: string[] = [];
const numbers = [
  0,
  -0,
  1,
  -1,
  2,
  255,
  256,
  -256,
  1.5,
  -1.5,
  0.5,
  2147483647,
  2147483648,
  -2147483648,
  -2147483649,
  4294967295,
  4294967296,
  4294967297.5,
  9007199254740991,
  9007199254740993,
  -9007199254740993,
  1e20,
  -1e20,
  1e300,
  5e-324,
  NaN,
  Infinity,
  -Infinity,
  6442450944.75,
];
type T = number | undefined | null;
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x & y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("0numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x & y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("0ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x & y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("0mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x | y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("1numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x | y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("1ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x | y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("1mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x ^ y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("2numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x ^ y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("2ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x ^ y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("2mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x << y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("3numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x << y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("3ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x << y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("3mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x >> y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("4numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x >> y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("4ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x >> y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("4mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x >>> y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("5numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x >>> y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("5ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x >>> y) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("5mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(~x) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("6numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(~x) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("6ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(~x) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("6mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x & 255) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("7numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x & 255) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("7ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x & 255) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("7mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x | 0) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("8numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x | 0) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("8ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x | 0) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("8mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x ^ -1) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("9numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x ^ -1) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("9ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x ^ -1) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("9mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String((x & y) | (x ^ 3)) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("10numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String((x & y) | (x ^ 3)) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("10ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String((x & y) | (x ^ 3)) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("10mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x >>> 0) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("11numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x >>> 0) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("11ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x >>> 0) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("11mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String((x | 0) === x ? 1 : 2) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("12numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String((x | 0) === x ? 1 : 2) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("12ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String((x | 0) === x ? 1 : 2) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("12mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x & 1 ? 3 : 4) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("13numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x & 1 ? 3 : 4) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("13ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(x & 1 ? 3 : 4) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("13mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(-(x | 0)) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("14numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(-(x | 0)) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("14ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String(-(x | 0)) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("14mixedNumbers " + r);
})();
(() => {
  const vals: any[] = numbers;
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String((x & 0xffff) * 3) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("15numbers " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, -4, 5, 6, 7, 80, 9];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String((x & 0xffff) * 3) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("15ints " + r);
})();
(() => {
  const vals: any[] = [1, 2, 3, 4, 2.5, 6, 7];
  const n = vals.length;
  let r = "";
  for (let turn = 0; turn < 2; turn++) {
    try {
      const l: T[] = [...vals, undefined, null, 3];
      for (let i = 0; i < l.length; i++) {
        const x = l[i]! as number,
          y = l[(i + 3) % l.length]! as number;
        r += String((x & 0xffff) * 3) + ",";
      }
    } catch (e: any) {
      r += e.name;
    }
  }
  out.push("15mixedNumbers " + r);
})();
console.log(out.join("\n"));
