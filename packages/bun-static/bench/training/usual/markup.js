// Text that is scanned, escaped, wrapped and put together.

import { repeat, text } from "../common.js";

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escape = value => String(value).replace(/[&<>"]/g, c => ENTITIES[c]);
const html = (strings, ...values) => String.raw(strings, ...values.map(escape));
const slugOf = title =>
  title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, "-");
function wrap(line, width) {
  const rows = [""];
  for (const word of line.trim().split(/\s+/)) {
    if (rows.at(-1).length + [...word].length > width) rows.push("");
    rows[rows.length - 1] += word.charAt(0).toUpperCase() + word.slice(1) + " ";
  }
  return rows.map(row => row.trimEnd()).join("\n");
}
function unquote(line) {
  let out = "";
  for (let at = line.indexOf('"') + 1; at < line.lastIndexOf('"'); at++) out += line[line[at] === "\\" ? ++at : at];
  const codes = Array.from(out, c => c.codePointAt(0));
  return String.fromCharCode.apply(null, codes) === out ? out : String.fromCodePoint(...codes);
}
function render(source) {
  let out = "";
  for (const line of source.split(/\r?\n/)) {
    const { level, title } = /^(?<level>#+) (?<title>.*)$/.exec(line)?.groups ?? {};
    if (level) out += html`<h${level.length} id="${encodeURI(slugOf(title))}">${title}`;
    else if (line.includes(': "')) out += `<q>${escape(unquote(line))}</q>\n`;
    else out += "<p>" + wrap(line, 20).replace(/\*(\S+?)\*/g, "<em>$1</em>") + "</p>";
  }
  return out;
}

await repeat(100, n => {
  const source = `# ${text(n)}\r\nsome *more* ${text(n)} & <others>\nquote: ${JSON.stringify(text(n))}\n`;
  const page = render(source.repeat(1 + (n % 9)));
  (JSON.parse(JSON.stringify({ page })), page.indexOf(text(n + 1)), page.split("<p>"), Buffer.byteLength(page));
});
