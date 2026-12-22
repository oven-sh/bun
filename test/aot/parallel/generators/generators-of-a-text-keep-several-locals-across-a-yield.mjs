// A generator whose source is a text that no build has seen runs in the interpreter, beside the compiled program. Where it is resumed it reads back every local that lives across the yield: one of them, two, and more than a few.
const part = process.argv.length > 99 ? "x" : "";
const make = count => {
  const names = Array.from({ length: count }, (_, i) => "v" + i);
  const source =
    "return function* (seed) { " +
    names
      .map(
        (name, i) =>
          `let ${name} = ${i % 3 === 2 ? `{ held: seed + ${i} }` : i % 3 === 1 ? `"t" + (seed + ${i})` : `seed + ${i} / 2`};`,
      )
      .join(" ") +
    " let step = 0; while (step < 3) { const sent = yield [" +
    names.map((name, i) => (i % 3 === 2 ? `${name}.held` : name)).join(", ") +
    "].join(); step++; " +
    names.map((name, i) => (i % 3 === 2 ? `${name} = { held: ${name}.held + sent };` : `${name} += sent;`)).join(" ") +
    " } return step + names(); function names() { return " +
    JSON.stringify(":" + names.length) +
    "; } }" +
    part;
  return new Function(source)();
};
for (const count of [1, 2, 3, 8, 40]) {
  const generators = [make(count)(10), make(count)(20)];
  // Two generators of one function are stepped in turns, so each resumes with what it stored, not with what the other did.
  const seen = [[], []];
  for (let sent = 0; sent < 5; sent++) {
    for (const [which, generator] of generators.entries()) {
      const step = generator.next(sent);
      seen[which].push((step.done ? "done " : "") + step.value);
    }
  }
  console.log(count, seen[0].join(" | "));
  console.log(count, seen[1].join(" | "));
}

// An await suspends a function as a yield does.
const awaits = new Function(
  "return async function (a) { let x = a + 1, y = { a }, z = 'z' + a, w = 0.5 * a; await null; x += 1; y = { a: y.a + x }; await null; return [x, y.a, z, w].join(); }" +
    part,
)();
console.log(await awaits(4), await awaits(7));
const yieldsAndAwaits = new Function(
  "return async function* (a) { let x = a + 1, y = [a], z = 'z' + a; for (let i = 0; i < 3; i++) { await null; y.push(x + i); yield y.join() + z; x *= 2; } return x; }" +
    part,
)();
for await (const value of yieldsAndAwaits(3)) console.log(value);
