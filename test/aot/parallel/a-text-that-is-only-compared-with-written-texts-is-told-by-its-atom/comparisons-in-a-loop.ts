// COUNT: operation:operationAOTAtomOfName = 3
// STATISTIC: LiteralHeadersCompared >= 3
// Three comparisons in a loop with texts that the type of the field names, over records that JSON.parse made. The program writes none of the three texts in any other place, and no object has one as a key.
// A text that holds an atom is told from a written text by the atom of that text, which the image keeps in a slot once somebody has asked for it. Here nobody else asks:
// each comparison read the characters at every turn. Now the first comparison that finds its slot empty asks the run time, once for each written text.
// The characters of the first text are compared in line, those of the other two by a stub: four, six and ten characters.
type Kind = "wren" | "linnet" | "sanderling";
function count(list: { kind: Kind }[]): number {
  let r = 0;
  for (const bird of list) {
    if (bird.kind === "wren") r += 1;
    r = (r * 3) % 1003;
    if ("linnet" === bird.kind) r += 2;
    if (bird.kind === "sanderling") r += 4;
  }
  return r;
}
const text =
  '[{"kind":"wren"},{"kind":"linnet"},{"kind":"sanderling"},{"kind":"wren"},{"kind":"gannet"},{"kind":"linnet"},{"kind":"sanderling"}]';
const birds: { kind: Kind }[] = JSON.parse(text);
// Texts of the same characters that hold no atom, and what is no text, go the way they went and answer the same.
const copies: { kind: Kind }[] = JSON.parse(text, (key, value) =>
  typeof value === "string" ? [...value].join("") : value,
);
const others: { kind: Kind }[] = JSON.parse('[{"kind":7},{"kind":null},{"kind":["wren"]},{}]');
let all = 0;
for (let turn = 0; turn < 1000; turn++) all = (all * 31 + count(birds)) % 1000003;
console.log(all, count(copies), count(birds.slice(3)), count(others));
