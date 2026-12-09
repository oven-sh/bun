// A lending library: what programs usually ask of PostgreSQL, MySQL and Redis, with stand-ins for the three.
const { RedisClient, SQL } = require("bun");
const net = require("node:net");
const { listening, rounds } = require("./common.js");

const all = (...parts) => Buffer.concat(parts.flat().map(part => Buffer.from(part)));
const packed = (how, size, ...more) => n => {
  const room = Buffer.alloc(size);
  room[how](n, 0, ...more);
  return room;
};
const high16 = packed("writeInt16BE", 2), high32 = packed("writeInt32BE", 4), high64 = packed("writeBigInt64BE", 8);
const low16 = packed("writeUInt16LE", 2), low24 = packed("writeUIntLE", 3, 3), low32 = packed("writeInt32LE", 4);
const counted = it => all(it.length < 251 ? [[it.length]] : [[253], low24(it.length)], it);
const written = day => day.toISOString().replace("T", " ").slice(0, 23);
const parts = day => all([[7]], low16(day.getUTCFullYear()), [written(day).slice(5, 19).split(/\D/).map(Number)]);

/** The numbers that the two have for it, and how each writes and packs it */
const text = { pg: 25, my: 253, written: it => Buffer.from(it), high: it => Buffer.from(it), low: it => counted(Buffer.from(it)) };
const whole = { pg: 23, my: 3, written: String, high: high32, low: low32 };
const large = { pg: 20, my: 8, written: String, low: n => packed("writeBigInt64LE", 8)(BigInt(n)) };
const real = { pg: 701, my: 5, written: String, high: packed("writeDoubleBE", 8), low: packed("writeDoubleLE", 8) };
const money = { ...text, pg: 1700, my: 246, high: undefined };
const truth = { pg: 16, my: 1, written: (it, isPg) => (isPg ? "ft" : "01")[+it], high: it => [+it], low: it => [+it] };
const moment = { pg: 1114, my: 12, written, high: day => high64(BigInt(day - 946684800000) * 1000n), low: parts };
const facts = { ...text, pg: 3802, my: 245 }, list = { ...text, pg: 1009 };
const picture = { ...text, pg: 17, my: 252, isBytes: true, written: (it, isPg) => (isPg ? "\\x" + Buffer.from(it).toString("hex") : it) };
const dayOf = i => new Date(1_500_000_000_000 + i * 86_401_000);
const TABLES = {
  books: { isbn: [large, i => 9783000000000 + i], title: [text, i => `Über ${i} Brücken`], pages: [whole, i => 90 + i],
    fee: [money, i => i + ".50"] },
  members: { number: [whole, i => i], mail: [text, i => `m${i}@example.com`], since: [moment, dayOf], owes: [truth, i => i % 3 === 0],
    likes: [facts, i => JSON.stringify({ shelf: i, tags: ["old", "new"] })], note: [text, i => (i % 4 ? null : "asks a lot")] },
  loans: { book: [large, i => i], member: [whole, i => -i], days: [real, i => i / 8], back: [moment, i => (i % 2 ? null : dayOf(i))] },
  covers: { book: [whole, i => i], picture: [picture, i => "p".repeat(300 + 50 * i)], words: [list, () => '{red,"dark blue"}'] },
};

function understood(query) {
  const table = TABLES[/ from (\w+)/.exec(query)?.[1]], word = /\w+/.exec(query)[0].toUpperCase();
  const columns = word === "SELECT" && table ? Object.entries(table) : [], isWrong = word === "SELECT" && !table;
  return { columns, word, isWrong, count: +(/limit (\d+)/.exec(query)?.[1] ?? 1), given: query.split(/\$\d+|\?/).length - 1, kept: {} };
}

/** `next` says how long the message at the start is. */
function server(opened, next, answer) {
  const known = new Map(), asked = query => known.get(query) ?? known.set(query, understood(query)).get(query);
  return listening(net.createServer(socket => {
    let rest = Buffer.alloc(0);
    const state = { socket, asked, statements: new Map(), within: "I" };
    socket.setNoDelay(true).on("error", () => {}).on("data", part => {
      rest = rest.length > 0 ? Buffer.concat([rest, part]) : part;
      socket.cork();
      for (let size; (size = next(rest, state)) <= rest.length; rest = rest.subarray(size)) {
        socket.write(answer(rest.subarray(0, size), state));
      }
      socket.uncork();
    });
    opened(socket);
  }));
}

const message = (kind, ...body) => all(kind, high32(all(...body).length + 4), ...body);
const times = (count, make) => Array.from({ length: count }, (_, i) => make(i));
const refused = message("E", "SERROR\0C42P01\0Mno such relation\0\0"), WITHIN = { BEGIN: "T", COMMIT: "I", ROLLBACK: "I" };
const described = ({ columns }) => columns.length === 0 ? message("n") : message("T", high16(columns.length),
  columns.map(([name, [kind]]) => all(name + "\0", high32(7), high16(1), high32(kind.pg), high16(-1), high32(-1), high16(0))));
function rowsOfPostgres(query, forms) {
  const cell = ([, [kind, make]], column, i) => {
    const it = make(i), bytes = it === null ? null : Buffer.from(forms[column] === "1" ? kind.high(it) : kind.written(it, true));
    return bytes === null ? high32(-1) : all(high32(bytes.length), bytes);
  };
  const row = i => message("D", high16(query.columns.length), query.columns.map((it, at) => cell(it, at, i)));
  const end = () => message("C", `${query.word === "INSERT" ? "INSERT 0" : query.word} ${query.count}\0`);
  return (query.kept[forms] ??= all(times(query.columns.length && query.count, row), end()));
}
const sizeOfMessage = (b, state) => (b.length < 5 ? 5 : state.isUp ? 1 + b.readInt32BE(1) : b.readInt32BE(0));
const postgres = () => server(() => {}, sizeOfMessage, (b, state) => {
  if (!state.isUp) return (state.isUp = true), message("R", high32(3));
  const [first, second] = b.toString("utf8", 5).split("\0", 2), ready = () => ((state.hasFailed = false), message("Z", state.within));
  const run = (query, forms) => ((state.within = WITHIN[query.word] ?? state.within), rowsOfPostgres(query, forms));
  const kind = String.fromCharCode(b[0]);
  if (kind === "p") return all(message("R", high32(0)), message("S", "TimeZone\0UTC\0"), message("K", high32(5), high32(6)), ready());
  if (kind === "S") return ready();
  if (kind === "Q") {
    const query = state.asked(first);
    return all(query.isWrong ? refused : [query.columns.length ? described(query) : "", run(query, "")], ready());
  }
  if (state.hasFailed) return "";
  if (kind === "P") state.statements.set(first, state.asked(second));
  if (kind === "P") return (state.hasFailed = state.asked(second).isWrong) ? refused : message("1");
  if (kind === "E") return run(state.bound, state.forms);
  if (kind === "D") {
    const query = b[5] === 83 ? state.statements.get(first.slice(1)) : state.bound;
    return all(b[5] === 83 ? message("t", high16(query.given), times(query.given, () => high32(25))) : "", described(query));
  }
  if (kind !== "B") return "";
  state.bound = state.statements.get(second);
  let at = 7 + first.length + second.length;
  at += 4 + 2 * b.readInt16BE(at);
  for (let left = b.readInt16BE(at - 2); left > 0; left--) at += 4 + Math.max(b.readInt32BE(at), 0);
  state.forms = times(b.readInt16BE(at), i => b[at + 3 + 2 * i]).join("");
  return message("2");
});

const packets = (first, bodies) => all(bodies.map((body, i) => all(low24(body.length), [[(first + i) & 255]], body)));
const fine = all([[0, 1, 9, 2, 0, 0, 0]]), wrong = all([[255]], low16(1146), "#42S02no such table");
const column = ([name, [kind]]) => all(["def", "library", "t", "t", name, name].map(it => counted(Buffer.from(it))), [[12]],
  low16(kind.isBytes ? 63 : 45), low32(255), [[kind.my]], low16(kind.isBytes ? 128 : 0), [[0, 0, 0]]);
function rowsOfMysql(query, isPacked) {
  if (query.columns.length === 0) return packets(1, [query.isWrong ? wrong : fine]);
  const row = i => {
    const nulls = Buffer.alloc((query.columns.length + 9) >> 3), cells = query.columns.map(([, [kind, make]], at) => {
      if (make(i) !== null) return isPacked ? Buffer.from(kind.low(make(i))) : counted(Buffer.from(kind.written(make(i), false)));
      nulls[(at + 2) >> 3] |= 1 << ((at + 2) & 7);
      return Buffer.from(isPacked ? [] : [251]);
    });
    return all(isPacked ? [[0], nulls] : [], cells);
  };
  const head = () => [Buffer.of(query.columns.length), ...query.columns.map(column)];
  return (query.kept[isPacked] ??= packets(1, [...head(), ...times(query.count, row), Buffer.of(254, 0, 0, 2, 0, 0, 0)]));
}
const greeting = all([[10]], "8.4.0\0", low32(3), "abcdefgh\0", low16(0xa68f), [[45, 2, 0]], low16(0x1bf), [[21]], Buffer.alloc(10),
  "ijklmnopqrst\0mysql_native_password\0");
const mysql = () => server(socket => socket.write(packets(0, [greeting])), b => (b.length < 4 ? 4 : 4 + b.readUIntLE(0, 3)), (b, state) => {
  if (!state.isUp) return (state.isUp = true), packets(b[3] + 1, [fine]);
  if (b[4] === 3) return rowsOfMysql(state.asked(b.toString("utf8", 5)), false);
  if (b[4] === 23) return rowsOfMysql(state.statements.get(b.readInt32LE(5)), true);
  if (b[4] !== 22) return b[4] === 25 || b[4] === 1 ? "" : packets(1, [fine]);
  const query = state.asked(b.toString("utf8", 5)), id = state.statements.size + 1;
  if (query.isWrong) return packets(1, [wrong]);
  state.statements.set(id, query);
  const head = all([[0]], low32(id), low16(query.columns.length), low16(query.given), [[0, 0, 0]]);
  return packets(1, [head, ...times(query.given, () => column(["?", [text]])), ...query.columns.map(column)]);
});

const bulk = it => (it === undefined ? "_\r\n" : `$${Buffer.byteLength(it)}\r\n${it}\r\n`), stored = new Map(), hearing = new Set();
function wordsOf(b, state) {
  let end = b.indexOf(13), at = end + 2;
  state.words = [];
  for (let left = end < 0 ? 1 : +b.latin1Slice(1, end); left > 0; left--) {
    if (end < 0 || (end = b.indexOf(13, at)) < 0) return Infinity;
    at = end + 4 + +b.latin1Slice(at + 1, end);
    state.words.push(b.toString("utf8", end + 2, at - 2));
  }
  return at;
}
const redis = () => server(() => {}, wordsOf, (b, { socket, words: [order, key, ...more] }) => {
  if (order === "HELLO") return "%2\r\n+server\r\n+redis\r\n+proto\r\n:3\r\n";
  if (order === "SET") return stored.set(key, more[0]), "+OK\r\n";
  if (order === "GET") return bulk(stored.get(key));
  if (order === "MGET" || order === "HMGET") return `*${more.length + 1}\r\n` + [key, ...more].map(it => bulk(stored.get(it))).join("");
  if (order === "HGETALL") return "%3\r\n" + ["name", "Ada", "since", "2019", "owes", "0"].map(bulk).join("");
  if (order === "SMEMBERS") return "~3\r\n" + ["a", "bb", "ccc"].map(bulk).join("");
  if (order === "SUBSCRIBE") return hearing.add(socket), `>3\r\n${bulk("subscribe")}${bulk(key)}:1\r\n`;
  if (order === "PUBLISH") for (const other of hearing) other.write(`>3\r\n${bulk("message")}${bulk(key)}${bulk(more[0])}`);
  return order === "NONSENSE" ? "-ERR unknown command\r\n" : ":1\r\n";
});

async function lend(address) {
  const sql = new SQL(address, { max: 4 }), exact = new SQL(address, { max: 1, bigint: true }), nothing = () => {};
  await rounds(400, async i => {
    await sql`select * from members where number = ${i} and mail = ${"m@example.com"}`;
    await sql`select * from books limit 25`;
    await exact`select * from loans where back is null limit 60`;
    await sql`select * from covers limit 7`.values();
    await sql`select * from members limit 40`.simple();
    await Promise.all(times(30, n => sql`select * from books where pages > ${n} limit 2`));
    await sql`insert into loans ${sql({ book: i, member: 5, back: dayOf(i), note: null })}`;
    await sql`update members set ${sql({ mail: "x@example.com", owes: false })} where number in ${sql([1, 2, i])}`;
    await sql.begin(async within => void (await within`delete from loans where book = ${i}`, await within`select * from loans limit 3`));
    await sql.unsafe("select * from books where title = " + (address.startsWith("mysql") ? "?" : "$1"), ["a"]);
    if (i % 10 > 0) return;
    await sql`select * from members limit 900`;
    await sql`select * from loans limit 300`.raw();
    await sql`insert into books ${sql(times(40, n => ({ isbn: n, title: "t".repeat(n * 30), cover: Buffer.alloc(n) })))}`;
    await sql`select * from nowhere`.catch(nothing);
    await sql.begin(() => Promise.reject(new Error("no"))).catch(nothing);
    const other = new SQL(address, { max: 1 });
    await other`select * from books`;
    await other.close();
  });
}

async function remember(address) {
  const store = new RedisClient(address), ear = new RedisClient(address);
  let heard;
  await ear.subscribe("returns", () => heard());
  await rounds(1500, async i => {
    await store.set("member:" + (i % 50), JSON.stringify({ i, note: "é".repeat(i % 7 ? 9 : 9000) }));
    await store.get("member:" + (i % 60));
    await Promise.all(times(20, n => (n % 2 ? store.incr("visits") : store.getBuffer("member:" + n))));
    await Promise.all([store.mget("member:1", "member:2", "none"), store.hgetall("card"), store.smembers("tags"), store.expire("a", 9)]);
    await store.send("NONSENSE", ["a"]).catch(() => {});
    await new Promise(done => ((heard = done), store.publish("returns", "book " + i)));
  });
}

(async () => {
  await lend(`postgres://clerk:word@127.0.0.1:${await postgres()}/library`);
  await lend(`mysql://clerk:word@127.0.0.1:${await mysql()}/library`);
  await remember(`redis://127.0.0.1:${await redis()}`);
  process.exit(0);
})();
