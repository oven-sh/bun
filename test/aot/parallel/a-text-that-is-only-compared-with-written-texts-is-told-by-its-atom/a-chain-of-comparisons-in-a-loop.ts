// COUNT: operation:operationAOTAtomOfName = 4
// STATISTIC: LiteralChainsSwitched >= 1
// STATISTIC: LiteralHeadersCompared >= 4
// A chain of comparisons in a loop over texts that JSON.parse made, which the build emits as a switch. The program writes none of the four texts in any other place, and no object has one as a key.
// A text that holds an atom is told from a written text by the atom of that text, which the image keeps in a slot once somebody has asked for it. Here nobody else asks:
// the chain read the characters of every such text at every turn. Now the first comparison that finds a slot empty asks the run time, once for each written text.
function weigh(list: string[]): number {
  let r = 0;
  for (const kind of list) {
    if (kind === "fulmar") r += 1;
    else if (kind === "petrel") r += 2;
    else if (kind === "skua") r += 3;
    else if (kind === "tern") r += 4;
    r = (r * 3) % 1003;
  }
  return r;
}
const birds: string[] = JSON.parse(
  '["fulmar","petrel","skua","tern","gannet","fulmar","petrel","skua","tern","gannet"]',
);
// Texts of the same characters that hold no atom, a text that is no case and what is no text go the way they went and answer the same.
const copies: string[] = birds.map(bird => [...bird].join(""));
const others = [birds[0]!.slice(1), birds[3] + "s", "", 7 as never, null as never, {} as never];
let all = 0;
for (let turn = 0; turn < 1000; turn++) all = (all * 31 + weigh(birds)) % 1000003;
console.log(all, weigh(copies), weigh(birds.slice(5)), weigh(others));
