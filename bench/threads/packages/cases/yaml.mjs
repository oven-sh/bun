import { load } from "js-yaml";
const job = s => load(s);
const touch = r => Object.keys(r).length;
function consume(v) {
  if (typeof v === "string") return v.length;
  let t = 1;
  if (Array.isArray(v)) for (const x of v) t += consume(x);
  else if (typeof v === "object" && v !== null) for (const k in v) t += consume(v[k]);
  return t;
}
