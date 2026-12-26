// Rows of each width keep their values in another way.
import { Database } from "bun:sqlite";

const db = new Database();
const NAMES = [
  n => `c${n}`,
  n => (n ? `d${n}` : "length"),
  n => `é日${n % 200}`,
  n => (n % 50 ? `e${n}` : n),
  n => "f".repeat(n + 1),
];
for (const width of [6, 8, 30, 62, 128, 129, 240, 241, 600, 1021, 1022, 2000])
  for (const nameOf of NAMES) {
    const columns = Array.from(
      { length: width },
      (_, n) => `${["i + " + n, "char(i)", "'row ' || i"][n % 3]} as "${nameOf(n)}"`,
    );
    const query = db.query(
      `with t(i) as (select 1 union all select i + 1 from t where i < ${width > 600 ? 9 : 300}) select ${columns} from t`,
    );
    const rows = [...query.all(), query.get()];
    const [first, last] = [nameOf(1), nameOf(width - 1)];
    rows.at(-2).added = 1;
    delete rows.at(-3)[first];
    delete rows.at(-4)[last];
    Object.freeze(rows.at(-5));
    Object.defineProperty(rows.at(-6), last, { get: () => "got" });
    const copies = rows.slice(-8).flatMap(row => {
      const { c0, [last]: value, ...rest } = row;
      const keys = [];
      for (const key in row) keys.push(key);
      return [
        c0,
        value,
        rest,
        keys,
        { ...row },
        { a: 1, ...row, b: 2 },
        Object.assign({}, row),
        Object.entries(row),
        structuredClone(row),
      ];
    });
    console.log(width, Bun.hash(JSON.stringify([rows, copies])), Object.isFrozen(rows.at(-7)));
  }
