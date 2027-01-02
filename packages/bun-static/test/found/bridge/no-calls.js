// A timeout stops functions that call nothing, and loops that look like a short scan.
import vm from "node:vm";

const keys = Array.from({ length: 1e6 }, (_, n) => n + process.argv.length);
const context = vm.createContext({
  keys,
  sum(list) {
    let sum = 0;
    for (let n = 0; n < list.length; n++) sum += n;
    return sum;
  },
  pairs: () =>
    keys.map(key => {
      let count = 0;
      for (let n = 0; n < keys.length; n++) if (keys[n] % 7 < key) count++;
      return count;
    }),
  branches() {
    let depth = 0;
    const twice = () => (++depth < 100 && o.both + o.both, depth--);
    const o = Object.defineProperty({}, "both", { get: twice });
    return o.both;
  },
  endless: { length: Infinity },
});
for (const code of process.argv[2] ? [process.argv[2]] : ["sum(endless)", "pairs()", "branches()"])
  try {
    vm.runInContext(code, context, { timeout: 50 });
  } catch (error) {
    console.log(code, error.code);
  }
