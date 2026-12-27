function side() {
  return {
    holder: n => ({ text: "".padEnd(100_000, n) }),
    fill(holder) {
      for (let n = 0; n < 300; n++) holder.text += "x".repeat(1000);
    },
  };
}
// The comment leaves the text to the engine.
const sides = [side(), require("node:vm").runInThisContext(`/* bun:jsc */ (${side})()`)];

// A gigabyte in all.
for (let n = 0; n < 2500; n++) sides[n % 2].fill(sides[1 - (n % 2)].holder(n));
const peak = /VmHWM:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status", "utf8"))[1] / 1024;
console.log(peak < 300 || peak);
