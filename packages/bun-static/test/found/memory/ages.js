// parts, sealed, parts check
import { check, zero } from "./common.js";

// Each holder is stored to once in a while, and is read between none and several collections later.
const holders = Array.from({ length: 97 + zero }, () => ({ list: [], map: new Map(), keyed: {}, wide: Array(2000) }));
for (let n = zero, litter; n < 6000; n++) {
  const holder = holders[(n * n) % holders.length];
  if (holder.heir) {
    const { heir, list, map, keyed, wide, at } = holder;
    const texts = [heir.text, list.pop()(), map.get(0)[0], keyed["key" + at].text, wide[at % 2000].text];
    check(
      texts.join(),
      texts.every(text => text === "text of " + at),
    );
    delete keyed["key" + at];
  }
  const text = () => "text of " + n;
  holder.at = n;
  holder.heir = Object.create({ text: text() });
  holder.list.push(
    (
      kept => () =>
        kept
    )(text()),
  );
  holder.map.set(0, [holder.heir.text]);
  holder.keyed["key" + n] = { text: text() };
  holder.wide[n % 2000] = { text: text() };
  for (let k = 0; k < 200; k++) litter = holders.litter = { k, next: k % 50 && litter };
}
console.log("done");
