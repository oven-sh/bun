// COUNT: operation:operationAOTAtomOfName = 8
// STATISTIC: LiteralHeadersCompared >= 8
// A switch in a loop over texts that JSON.parse made, where the program writes none of the eight texts in any other place and no object has one as a key.
// A text that holds an atom is told from a written text by the atom of that text, which the image keeps in a slot once somebody has asked for it. Here nobody else asks:
// the switch read the characters of every such text at every turn. Now the first comparison that finds a slot empty asks the run time, once for each written text.
function weigh(list: string[]): number {
  let r = 0;
  for (const kind of list) {
    switch (kind) {
      case "plover":
        r += 1;
        break;
      case "dunlin":
        r += 2;
        break;
      case "curlew":
        r += 3;
        break;
      case "godwit":
        r += 4;
        break;
      case "whimbrel":
        r += 5;
        break;
      case "avocet":
        r += 6;
        break;
      case "lapwing":
        r += 7;
        break;
      case "redshank":
        r += 8;
        break;
    }
    r = (r * 3) % 1003;
  }
  return r;
}
const birds: string[] = JSON.parse(
  '["plover","dunlin","curlew","godwit","whimbrel","avocet","lapwing","redshank","gannet","plover","dunlin","curlew","godwit","whimbrel","avocet","lapwing","redshank","gannet"]',
);
// Texts of the same characters that hold no atom, a text that is no case and what is no text go the way they went and answer the same.
const copies: string[] = birds.map(bird => [...bird].join(""));
const others = [birds[0]!.slice(1), birds[0] + "s", "", 7 as never, null as never, undefined as never];
let all = 0;
for (let turn = 0; turn < 1000; turn++) all = (all * 31 + weigh(birds)) % 1000003;
console.log(all, weigh(copies), weigh(birds.slice(9)), weigh(others));
