import { parse } from "acorn";
const job = s => parse(s, { ecmaVersion: "latest" });
const touch = r => r.body.length;
function consume(v) {
  if (typeof v === "string") return v.length;
  let t = 1;
  if (Array.isArray(v)) for (const x of v) t += consume(x);
  else if (typeof v === "object" && v !== null) for (const k in v) t += consume(v[k]);
  return t;
}
