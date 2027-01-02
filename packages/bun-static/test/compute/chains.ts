// A program full of random chains of comparisons, for values of each representation. See src/chains.ts.
export function chains(seed: number) {
  const below = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
  const pick = <T>(...all: T[]) => all[below(all.length)];
  const some = (count: number, make: (n: number) => string) => Array.from({ length: count }, (_, n) => make(n));
  const SUBJECTS = [
    ["numbers", "n - 20"],
    ["numbers", "(n & 63) + 40"],
    ["numbers", "text.charCodeAt(n)"],
    ["numbers", "bytes[n]"],
    ["numbers", "(n - 20) / -2 * -1 + (n === 7 ? NaN : -0)"],
    ["numbers", "n < odd.length ? odd[n] : n - odd.length"],
    ["numbers", "n % 7 ? n : n % 2 ? null : true"],
    ["numbers", "n % 5 ? n : { valueOf: () => (out.push('asked'), n) }"],
    ["characters", "text[n]"],
    ["characters", "wide.charAt(n)"],
    ["characters", "text.slice(n, n + 1 + (n % 9 === 0)).toLowerCase()"],
    ["characters", "n < odd.length ? odd[n] : text[n - odd.length]"],
  ];
  const cases = some(48, n => {
    const [kind, subject] = SUBJECTS[n % SUBJECTS.length];
    const spell = (code: number) => (kind === "numbers" ? `${code}` : JSON.stringify(String.fromCharCode(code)));
    const constant = () =>
      below(14) ? spell(below(150)) : pick("0", "-1", "47.5", '"48"', '""', '"ab"', "null", "NaN");
    const test = (from = below(140)): string =>
      pick(
        () => `x === ${constant()}`,
        () => `${constant()} ${pick("===", "==")} x`,
        () => `(x >= ${spell(from)} && x <= ${spell(from + below(4))})`,
        () => `(${spell(from)} < x && x < ${spell(from + below(6))} && x !== ${spell(from + 2)})`,
        () => `!(x < ${spell(from)} || x > ${spell(from + 3)})`,
        () => (below(8) ? test() : pick(`(seen = ${test()})`, "n === 77", `x ${pick("<", ">=", "!=")} ${constant()}`)),
      )();
    const any = (least = 4) => some(5 * least + below(12), () => test()).join(" || ");
    const action = () =>
      pick(
        "out.push(x);",
        `r = ${below(3)};`,
        "r = x;",
        "continue;",
        "r = owned.length;",
        's += "!";',
        "r = bytes[x];",
      );
    const body = pick(
      () => `r = ${any()};`,
      () => `if (${any()}) { ${action()} } else { ${action()} }`,
      () => some(3 + below(4), () => `if (${any(1)}) { ${action()} }`).join(" else "),
      () => `const a = ${any(2)}, b = ${any(2)}; if (a || b || ${any(1)}) r = [a, b].join();`,
      () =>
        `switch (x) { ${some(18 + below(12), () => `case ${constant()}: ${pick("", "", "", "", action(), `${action()} break;`)}`).join(" ")} }`,
      () => `if (!(${any()})) continue; r = (${any(1)}) ? 1 : (${any(1)});`,
      () => `try { if (${any()}) throw owned; r = ${any()}; } catch (e) { r = e.length; }`,
      () => `r = (x => ${any()})(x) + (x => { if (${any()}) return 1; return x > ${constant()} ? 2 : 3; })(x);`,
    )();
    return `function case${n}(out) {
      let s = "", seen = false;
      for (let n = ${pick("0", "start")}; n < count; n++) {
        const x = ${subject}, owned = [n, n].slice(n & 1);
        let r;
        ${body}
        out.push(r, seen);
      }
      return out.map(x => (typeof x === "object" ? "object" : Object.is(x, -0) ? "-0" : String(x))).join() + s;
    }
    console.log(${n}, JSON.stringify(case${n}([])));`;
  });
  return `const count = 288 + process.argv.length, start = Math.sqrt(process.argv.length - 2);
    const bytes = Uint8Array.from({ length: count - 100 }, (_, n) => n);
    const text = String.fromCharCode(...bytes), wide = text + "\\u0141\\u3000";
    const odd = [undefined, null, true, false, "", "48", "0", "ab", -0, NaN, 48.5, 2 ** 32 + 48, -Infinity, 176];
    ${cases.join("\n")}`;
}
