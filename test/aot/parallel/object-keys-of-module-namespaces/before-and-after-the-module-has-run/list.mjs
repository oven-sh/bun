import * as names from "./names.mjs";
import { Names } from "./again.mjs";
const attempt = (what, work) => {
  let said;
  try {
    said = JSON.stringify(work());
  } catch (error) {
    said = error.name + ": " + error.message;
  }
  console.log(what + " " + said);
};
function keys() {
  return Object.keys(names);
}
function values() {
  return Object.values(names).map(value => (typeof value === "function" ? "function" : value));
}
function entries() {
  const list = [];
  for (let turn = 0; turn < 2; turn++)
    list.push(
      Object.entries(names)
        .map(entry => entry[0] + ":" + typeof entry[1])
        .join(),
    );
  return list;
}
function fresh() {
  const first = Object.keys(names);
  first.push("more");
  return [first.length, Object.keys(names).length, first === Object.keys(names)];
}
function again() {
  return Object.values(Names).length;
}
export const all = turn => {
  attempt(turn + " keys", keys);
  attempt(turn + " values", values);
  attempt(turn + " entries", entries);
  attempt(turn + " fresh", fresh);
  attempt(turn + " again", again);
};
