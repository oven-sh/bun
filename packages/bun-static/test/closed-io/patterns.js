// More patterns than the recent ones, which are made again while others of their kind are alive. Takes a seed and a count.
let seed = +process.argv[2];
const random = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const pick = list => list[random(list.length)];
const count = +process.argv[3];

const kept = [];
for (let n = 0; n < 20 * count; n++) {
  const id = random(700);
  const pattern = new RegExp(
    "^(?<id>a" + id + ")/?" + pick(["", "/", "\n", "[b-c]+"]),
    pick(["", "i", "gi", "ig", "y"]),
  );
  const match = pattern.exec(pick("aA") + id + "/bc");
  kept[random(1000)] = pattern;
  console.log(String(pattern), pattern.lastIndex, match?.[0], match?.groups.id, kept[id]?.test("a" + id + "/"));
}
