const { finish, same, together } = require("../lib.mjs");
const { parse, generate } = require("css-tree");

function work(id) {
  together();
  for (let i = 0; i < 200; i++) {
    const css = `.t${id} .n${i}>a:hover{color:#${id}${id}${id};margin:${i}px ${id}em}`.repeat(10 + id);
    same("css", generate(parse(css)), css);
  }
}

finish(id => new Thread(work, id));
