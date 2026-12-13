// What fills the digits of a number up is worked out at build time, and the digits go into a text that grows.
function ofNumber(list) {
  let out = "";
  for (const n of list) out += n.toString(16).padStart(2, String(0));
  return out;
}
function replaced(list) {
  let out = "";
  const zero = "o0".replace("o", "");
  for (let i = 0; i < list.length; i++) out += list[i].toString(16).padStart(2, zero);
  return out;
}
function fixed(list) {
  let out = "<";
  for (const n of list) out += n.toString(16).padStart(2, (0).toFixed(0)) + ",";
  return out;
}
function another(list) {
  let out = "";
  for (const n of list) out += n.toString(16).padStart(2, "xz".replace("x", ""));
  return out;
}
function two(list) {
  let out = "";
  for (const n of list) out += n.toString(16).padStart(4, "0" + String(1));
  return out;
}
function atEnd(list) {
  let out = "";
  for (const n of list) out += n.toString(16).padEnd(2, String(0));
  return out;
}
function written(list) {
  let out = "";
  for (const n of list) out += n.toString(16).padStart(2, "0");
  return out;
}
const lists = [new Uint8Array([0, 1, 15, 16, 200]), [3, 255, 4096, -1], []];
for (const f of [ofNumber, replaced, fixed, another, two, atEnd, written])
  for (const list of lists) console.log(f.name, f(list));
