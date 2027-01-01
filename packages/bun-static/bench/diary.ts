// bun bench/diary.ts <file> [rows]: sums up what BUN_STATIC_DIARY has written. Sizes are in MiB, and the times of phases in microseconds.
type Row = Record<string, number>;
const text = await Bun.file(process.argv[2]).text();
const rows: Row[] = text
  .trim()
  .split("\n")
  .map(line => JSON.parse(line));
const length = +(process.argv[3] ?? 24);
const sum = (list: Row[], key: string) => list.reduce((n, row) => n + (row[key] ?? 0), 0);
const show = (key: string, n: number) =>
  +(n / (/^[bd]_/.test(key) ? 2 ** 20 : key.startsWith("t_") ? 1000 : 1)).toPrecision(
    key === "ms" || key === "cpu" ? 6 : 3,
  );
const kindOf = ({ reason }: Row) =>
  (reason & 256 ? "rest" : reason & 128 ? "move" : reason & 2 ? "full" : reason & 64 ? "young" : "trusting") +
  (reason & 1 ? "" : "*");
const means = (list: Row[], keys: RegExp) =>
  Object.keys(list.at(-1) ?? {})
    .filter(key => keys.test(key))
    .map(key => key.replace(/^._/, "") + " " + show(key, sum(list, key) / list.length))
    .join(", ");
for (const row of rows) row.t_all = Object.keys(row).reduce((n, key) => n + (key.startsWith("t_") ? row[key] : 0), 0);
const last = rows.at(-1)!;
console.log(
  rows.length,
  "collections in",
  last.ms,
  "ms, cpu",
  last.cpu,
  "ms, collecting",
  Math.round(sum(rows, "t_all") / 1e6),
  "ms, allocated",
  show("b_", sum(rows, "b_new")),
  "MiB;",
  means([last], /^b_(image|build)/),
  "(* is between jobs)",
);
for (const [kind, list] of Map.groupBy(rows, kindOf)) {
  console.log(kind + ":", list.length, "times,", Math.round(sum(list, "t_all") / 1e6), "ms");
  if (sum(list, "t_all") < sum(rows, "t_all") / 30) continue;
  console.log(
    "  time:",
    means(
      list.filter(row => !("c_written" in row)),
      /^t_/,
    ),
  );
  console.log("  count:", means(list, /^n_|turns/));
  console.log("  size:", means(list, /^b_(?!image|build)/));
}
console.log(
  "cards:",
  means(
    rows.filter(row => "c_written" in row),
    /^c_/,
  ),
);
if ("d_born" in last)
  console.log(
    "survived, and died within so many MiB:",
    Object.keys(last)
      .filter(key => key.startsWith("d_"))
      .map(key => key.slice(2) + ": " + show(key, sum(rows, key)))
      .join(", "),
  );
const columns =
  "ms cpu turns t_all b_new b_expanded b_anon b_top b_pages b_large b_free b_holes b_used b_live b_young b_newcomers b_bulk b_allowance b_headroom b_haste b_fullAt n_leisure".split(
    " ",
  );
const most = (list: Row[], key = "d_born" in last ? "b_live" : "b_top") =>
  list.reduce((a, b) => (b[key] > a[key] ? b : a));
function print(title: string, list: Row[]) {
  console.log(title + "\nkind", ...columns.map(key => key.replace(/^._/, "")));
  for (const row of list) console.log([kindOf(row), ...columns.map(key => +show(key, row[key]).toFixed(1))].join(" "));
}
if (length) {
  const peak = rows.indexOf(most(rows));
  print(
    "The highest of each stretch:",
    Object.values(Object.groupBy(rows, (_, n) => Math.floor((n * length) / rows.length))).map(list => most(list!)),
  );
  print("Around the peak:", rows.slice(Math.max(peak - length + 5, 0), peak + 5));
}
export {};
