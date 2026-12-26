// COUNT: operation:operationAOTAtomOfName = 3
// STATISTIC: StringSwitchesByTable >= 1
// STATISTIC: LiteralHeadersCompared >= 3
// A switch over a field, in a function that JSON.parse calls for every record: it stands in no loop, so it asks the names of its cases and then a table of their characters.
// The program writes none of the three texts in any other place, and no object has one as a key.
// A text that holds an atom is told from a written text by the atom of that text, which the image keeps in a slot once somebody has asked for it. Here nobody else asks:
// every call went on to the table. Now the first call that finds a slot empty asks the run time, once for each written text.
type Bird = { kind: string };
function weightOf(bird: Bird): number {
  switch (bird.kind) {
    case "siskin":
      return 1;
    case "dipper":
      return 2;
    case "dotterel":
      return 3;
  }
  return 0;
}
let all = 0;
const weigh = (key: string, value: unknown) => {
  if (value && typeof value === "object" && "kind" in value) all = (all * 31 + weightOf(value as Bird)) % 1000003;
  return value;
};
const text =
  '[{"kind":"siskin"},{"kind":"dipper"},{"kind":"dotterel"},{"kind":"gannet"},{"kind":"dipper"},{"kind":7},{"kind":null},{}]';
for (let turn = 0; turn < 1000; turn++) JSON.parse(text, weigh);
// A text of the same characters that holds no atom goes to the table as it did.
const birds: Bird[] = JSON.parse(text);
console.log(all, weightOf({ kind: [...birds[2]!.kind].join("") }), weightOf({ kind: birds[1]!.kind + "s" }));
