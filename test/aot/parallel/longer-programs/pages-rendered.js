// A program that runs for a while: a small markup renderer.
const escape = s => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function inline(s) {
  return escape(s)
    .replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/\*(.+?)\*/g, "<i>$1</i>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => `<a href="${u}">${t}</a>`);
}
function render(text) {
  const out = [];
  let list = null,
    code = null;
  for (const line of text.split("\n")) {
    if (code !== null) {
      if (line === "```") {
        out.push(`<pre>${escape(code.join("\n"))}</pre>`);
        code = null;
      } else code.push(line);
      continue;
    }
    const m = /^(#{1,6}) (.*)$|^[-*] (.*)$|^(```)\w*$|^> ?(.*)$/.exec(line);
    if (list && !(m && m[3] !== undefined)) {
      out.push("<ul>" + list.map(i => `<li>${i}</li>`).join("") + "</ul>");
      list = null;
    }
    if (!line.trim()) continue;
    if (!m) out.push(`<p>${inline(line)}</p>`);
    else if (m[1]) out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`);
    else if (m[3] !== undefined) (list ??= []).push(inline(m[3]));
    else if (m[4]) code = [];
    else out.push(`<blockquote>${inline(m[5])}</blockquote>`);
  }
  if (list) out.push("<ul>" + list.map(i => `<li>${i}</li>`).join("") + "</ul>");
  if (code) out.push("<pre>" + code.join("\n"));
  return out.join("\n");
}
let total = 0,
  mixed = 0;
for (let i = 0; i < 2500; i++) {
  const text = `# Title ${i}\n\nSome *text* with **bold ${i}** and \`code <${i}>\` & [link](u${i}).\n\n- one\n- two ${"x".repeat(i % 9)}\n${i % 3 ? "- three\n" : "\n"}\`\`\`js\nvar a = ${i} < 2;\n${i % 50 === 0 ? "" : "```\n"}> quote "${i}"\n${"plain line\n".repeat(i % 4)}`;
  const html = render(text);
  total += html.length;
  mixed = (mixed * 31 + html.charCodeAt(i % html.length)) >>> 0;
  if (i === 7) console.log(html);
}
console.log(total, mixed);
