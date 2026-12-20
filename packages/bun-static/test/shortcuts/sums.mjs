import { fresh, noisy, NUMBERS, ODD, steps, table } from "./show.mjs";

const step = (name, value) => (steps.push(name), value);
function* paused(a) {
  return "<" + a + (yield) + ">" + (yield);
}

setTimeout(async () => {
  const objects = [
    noisy("a", 1, "one"),
    noisy("b", {}, "text"),
    noisy("c", {}, {}),
    { [Symbol.toPrimitive]: hint => step(hint, hint) },
    { valueOf: () => null.x },
    Object.create(null),
    new String("boxed"),
    [1, [2]],
    new Date(0),
  ];
  const all = [
    ...NUMBERS,
    ...ODD.filter(x => typeof x !== "symbol"),
    ...objects,
    fresh("caf\xe9"),
    fresh("\u3042\u3044"),
    "-".repeat(9000),
  ];
  const few = [1, "", "b", undefined, 2n, noisy("e", 2, "two")];
  table("symbol", a => "<" + a + ">", [Symbol("s"), noisy("d", Symbol("d"))]);
  table("one", (a, b) => [a + b, b + a], all, few);
  table("between", (a, b) => "<" + a + b + ">", all, few);
  table("numbers first", (a, b) => a + b + "" + a + b, all, few);
  table("order", (a, b) => step(1, a) + `${step(2, b)}` + step(3, b) + step(4, a), all, few);
  table("nested", (a, b) => "(" + (a + b) + ("[" + b + a) + `${a}`, all, few);
  table("assigned", (a, b) => a + `${(a = b)}` + a + (a = 1) + a++ + a, all, few);
  table("empty", (a, b) => "" + a + "" + b + "", all, few);
  table("many", (a, b) => a + b + "," + a + b + 1 + a + b + null + a + b + "," + a + b + a + b + ".", few, few);
  table(
    "changed by a conversion",
    a => {
      let later = "old";
      const first = { valueOf: () => ((later = "new"), a) };
      return first + ":" + later + ((later = "old"), first) + later;
    },
    few,
  );
  table(
    "paused",
    (a, b) => {
      const running = paused(a);
      return [running.next(), step("second", running.next(b)), running.next(a)];
    },
    few,
    few,
  );
  console.log("<" + (await 1) + objects[0] + (await objects[0]) + ">");

  // Each length around those that the runtime has a way of its own for.
  const letters = Array.from({ length: 300 }, (_, n) => String.fromCharCode(33 + (n % 200))).join("");
  let hash = 0;
  for (const end of ["", "!", "\u3042"])
    for (let n = 0; n < 280; n += n < 70 ? 1 : 7)
      for (let k = 0; k < 70; k++) {
        const [a, b] = [letters.slice(0, n), letters.slice(n % 9, (n % 9) + k)];
        for (const sum of [a + b, `${a}${b}${end}`, "" + end + b + a, a + "" + end + b + end + b]) {
          for (let at = 0; at < sum.length; at++) hash = (hash * 31 + sum.charCodeAt(at)) | 0;
          hash += sum === sum.split("").join("");
        }
      }
  console.log(hash);

  // Long ones are added one by one, whether or not they are kept.
  const long = ["", "a", letters, letters.repeat(40), letters + "\u3042"];
  const kinds = (a, b) => [a + "-" + b, a + "" + b + a, "<" + a + b + 1 + a + b];
  const lengths = (a, b) => [(a + "-" + b).length, (a + "" + b + a).length, ("<" + a + b + 1 + a + b).length];
  table("long", (a, b) => [kinds(a, b).map(text => Bun.hash(text)), lengths(a, b)], long, long);

  // A sum that only has one of its operands is that string, which appending must not change.
  let grown = letters;
  const kept = [];
  for (let n = 0; n < 200; n++) {
    kept.push("" + grown + letters.slice(0, 0), `${grown}${""}`);
    grown += n;
    grown = grown + "," + n + ";";
  }
  console.log(kept.map(text => text.length + text.slice(-3)).join());
});
