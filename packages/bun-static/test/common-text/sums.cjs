// Nothing reads these strings, or only once, so no step may take the time of a copy.
function side() {
  const length = +process.argv[2];
  const around = text => "[" + text + "]";
  return {
    holder: () => ({
      text: "a".repeat(length),
      second: "b".repeat(length),
      wide: "\u3042".repeat(length / 2),
      kept: [],
      lengthOf: text => text.length,
      same: text => text,
      read: text => text.indexOf("zz", text.length - 4),
      keep(text, steps) {
        if (this.kept.push(text) % (steps / 4) === 0) this.kept.forEach(this.read);
      },
    }),
    sums: {
      prefix: (own, other) => other.lengthOf("body: " + (own.text += "x")),
      suffix: (own, other) => other.lengthOf((own.text += "x") + "\n"),
      front: (own, other) => other.lengthOf(">" + (own.text = "x" + own.text)),
      numbered: (own, other, n) => (other.last = n + ": " + (own.text += n % 10) + " (" + n + ")"),
      wide: (own, other) => (other.last = "\u3042" + (own.text += "x")),
      several: (own, other) => (other.last = (own.text += "x") + "|" + (own.second += "y") + "|" + (own.wide += "z")),
      returned: (own, other) => (own.last = other.same(around((own.text += "x")))),
      trial: (own, other) => (other.text + "\n").length < 2 ** 30 && (other.text += "x"),
      ownTrial: (own, other) => ((own.last = own.text + "\n"), other.lengthOf((own.text += "x"))),
      passedTrial: (own, other) => ((other.last = other.text + "\n"), (other.text += "x")),
      listeners(own, other, n) {
        if (n % 300 === 0) own.kept = Array.from({ length: 10 }, () => around((own.text += "x")));
        other.last = own.kept[n % 10];
      },
      deep(own, other, n) {
        let text = (own.text += "x");
        for (let k = 0; k < 20; k++) text = k % 3 ? text + k : n + text;
        other.last = text;
      },
    },
    rereads: {
      consumed: (own, other) => (other.last = own.text = own.text.slice(1)),
      part: (own, other, n) => other.read((other.last = own.text.slice(n, n + length / 3))),
      sum: (own, other, n) => (other.last = own.text + n),
      sumOfPart: (own, other, n) => (other.last = own.text.slice(n % 999, length / 3) + "..."),
    },
    doubled: {
      sum: (own, other) => other.lengthOf((own.text += "x") + own.text),
      repeated: (own, other, n) => (other.last = n + (own.text += "x").repeat(3)),
    },
    aroundRepeat: {
      prefix: (own, other, n) => (other.last = n + (own.kept[0] ??= "ab".repeat(length))),
    },
    // These are flattened once in Bun.
    readSums: {
      inTurn(own, other, n) {
        other.lengthOf("<" + (own.text += "x") + ">");
        if (n > 5000) other.read((own.kept[n % 3] ??= around(own.text)));
      },
      keptFirst(own, other, n, steps) {
        if (n < 5000) return other.lengthOf("<" + (own.text += "x") + ">");
        other.keep((own.kept[n % 10] ??= around(own.text)), steps);
      },
      storedFirst(own, other, n) {
        if (n < 5000) return other.lengthOf("<" + (own.text += "x") + ">");
        own.read((other.last = other.last ?? around(own.text)));
      },
    },
  };
}
// The comment leaves the text to the engine.
const sides = [side(), require("node:vm").runInThisContext(`/* bun:jsc */ (${side})()`)];

// Characters in the engine's own memory are copied each time.
for (const [caller, callee] of process.argv[3] === "rereads" ? [sides] : [sides, sides.toReversed()]) {
  for (const [name, step] of Object.entries(caller[process.argv[3]])) {
    const holders = [caller.holder(), callee.holder()];
    // These pass a sum that the engine has flattened. That is in its own memory, too.
    const most = caller === sides[1] && (name === "inTurn" || name === "keptFirst") ? 20000 : Infinity;
    for (let n = 0, steps = Math.min(process.argv[4], most); n < steps; n++) step(...holders, n, steps);
    console.log(name, ...holders.map(({ text, last }) => Bun.hash(text + last)));
  }
}
const megabytes = /VmHWM:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status"))[1] >> 10;
if (megabytes > process.env.MOST_MEGABYTES) console.log(megabytes, "MB");
