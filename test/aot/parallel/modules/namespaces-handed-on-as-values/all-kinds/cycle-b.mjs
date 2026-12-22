import * as a from "./cycle-a.mjs";
const reads = { value: o => o.value, call: o => o.call(), hoisted: o => o.hoisted() };
export function look(when) {
  const seen = [when];
  for (const key of Object.keys(reads)) {
    for (let i = 0; i < 30; i++) {
      let got;
      try {
        got = reads[key](a);
      } catch (e) {
        got = e.name;
      }
      if (i === 0 || seen.at(-1) !== key + got) seen.push(key + got);
    }
  }
  return seen.join(" ");
}
