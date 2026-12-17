const { finish, same, threw, together } = require("../lib.mjs");
const mysql = require("mysql2/promise");

async function work(id) {
  together();
  const pool = mysql.createPool({ uri: "mysql://pk:pk@127.0.0.1:23306/pk", connectionLimit: 2 });
  // Row parsers are cached by column names in one LRU, so keep adding to it and reading from it.
  for (let i = 0; i < 4000; i++) {
    const column = `t${id}_c${i >> 1}`, text = `thread ${id} query ${i}`;
    const [rows] = await pool.query("select ? as ??", [text, column]);
    same("rows", JSON.stringify(rows), JSON.stringify([{ [column]: text }]));
  }
  await pool.end();
}

finish(id => new Thread(() => work(id).catch(threw)));
