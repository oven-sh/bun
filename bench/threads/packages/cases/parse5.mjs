import { parse } from "parse5";
const job = s => parse(s);
const touch = r => r.childNodes.length;
function consume(n) {
  let t = n.nodeName.length + (n.value?.length ?? 0);
  if (n.attrs) for (const a of n.attrs) t += a.value.length;
  if (n.childNodes) for (const c of n.childNodes) t += consume(c) + (c.parentNode === n);
  return t;
}
const toJSON = n => {
  if (n.childNodes) for (const c of n.childNodes) ((c.parentNode = null), toJSON(c));
  return n;
};
const fromJSON = n => {
  if (n.childNodes) for (const c of n.childNodes) ((c.parentNode = n), fromJSON(c));
  return n;
};
