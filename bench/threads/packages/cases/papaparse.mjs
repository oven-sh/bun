import Papa from "papaparse";
const job = s => Papa.parse(s, { header: true, dynamicTyping: true }).data;
const touch = r => r.length;
function consume(rows) {
  let t = 0;
  for (const r of rows) t += r.id + r.path.length + r.bytes + r.lines + r.test + r.sample.length;
  return t;
}
