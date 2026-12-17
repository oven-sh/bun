const { finish, together } = require("../lib.mjs");
const golden = require("../golden/highlight.js.json");
const hljs = require("highlight.js");

function work(id) {
  together();
  return Array.from({ length: 60 }, (_, i) => {
    const code = `// file ${id}\nfunction f${id}(a, b = ${i}) { return a > ${id} ? "s${i}" : [null, /x${id}/g]; }\n`.repeat(8 + id);
    return hljs.highlight(code, { language: "javascript" }).value;
  });
}

finish(id => new Thread(work, id), golden);
