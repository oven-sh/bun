function side() {
  return {
    holder: text => ({
      text,
      list: [text],
      next() {
        return (this.text += "x");
      },
      lengthOf: text => text.length,
      longer: text => text + "x",
    }),
    // What is left of a longer string could grow behind that for a long time.
    rest(other) {
      let text = "";
      while (text.length < 2 ** 24) other.lengthOf((text += "".padEnd(2 ** 16, text.length)));
      text = text.slice(text.length * 0.6);
      for (let n = 0; n < 1_000_000; n++) other.lengthOf((text += "x"));
      return text;
    },
    steps: {
      result: (own, other) => other.next(),
      argument: (own, other) => other.lengthOf((own.text += "x")),
      property: (own, other) => (other.text += "x"),
      element: (own, other) => (other.list[0] += "x"),
      wide: (own, other) => (other.text += "\u3042"),
      around: (own, other) => (other.text = "(" + other.text + ")"),
      both: (own, other) => (own.text = other.longer(own.text + "y")),
      several: (own, other) => (own.next(), own.next(), other.lengthOf(own.next())),
      consumed: (own, other) => (other.text = other.text.slice(9)),
    },
  };
}
// The comment leaves the text to the engine.
const sides = [side(), require("node:vm").runInThisContext(`/* bun:jsc */ (${side})()`)];

for (const [caller, callee] of [sides, sides.toReversed()]) {
  for (const [name, step] of Object.entries(caller.steps)) {
    const holders = [caller, callee].map(({ holder }) => holder("a".repeat(2 ** 23)));
    for (let n = 0; n < 200_000; n++) step(...holders);
    console.log(name, ...holders.map(({ text, list }) => Bun.hash(text + list[0])));
  }
  console.log(Bun.hash(caller.rest(callee.holder(""))));
  // Many take turns, and the engine collects between two of them.
  const holders = Array.from({ length: 40 }, (_, n) => callee.holder("".padEnd(process.argv[2], n)));
  for (let n = 0; n < 20_000; n++) {
    for (const holder of holders) caller.steps.property(null, holder);
    if (n % 200 === 0) Bun.gc(true);
  }
  console.log(Bun.hash(holders.map(({ text }) => Bun.hash(text)).join()));
}
