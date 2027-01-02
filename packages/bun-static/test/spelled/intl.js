import { below, pick, report, text } from "../hosts/random.js";

const isWild = process.argv[3] === "wild";
const locale = () =>
  isWild && !below(5)
    ? pick("de-u-nu-thai", "x", ["fr", "de"], "", "th-TH", "fa", "zh-TW")
    : pick(undefined, "en", "en-GB", "de-DE", "ja", "fr", ["es"], [], "EN-us", "sv", "ru", "xx");
function options(table) {
  const out = {};
  for (const [key, ...values] of table)
    if (!below(4)) out[key] = isWild && !below(9) ? pick("other", 30, null, 1.5, "true", "2") : pick(...values);
  return below(9) ? out : undefined;
}
const [COUNT, WIDTH, STYLE] = [
  ["numeric", "2-digit"],
  ["long", "short", "narrow"],
  ["full", "long", "medium", "short"],
];
const DATE = [
  ["weekday", ...WIDTH],
  ["era", "short"],
  ["year", ...COUNT],
  ["month", ...COUNT, ...WIDTH],
  ["day", ...COUNT],
  ["hour", ...COUNT],
  ["minute", ...COUNT],
  ["second", ...COUNT],
  ["fractionalSecondDigits", 2],
  ["timeZoneName", "short", "longOffset"],
  ["hour12", true, false],
  ["hourCycle", "h11", "h12", "h23", "h24"],
  ["timeZone", "UTC", "asia/tokyo"],
];
const NUMBER = [
  ["style", "decimal", "percent"],
  ["notation", "compact"],
  ["compactDisplay", "long"],
  ["minimumFractionDigits", 0, 1],
  ["maximumFractionDigits", 1, 4],
  ["minimumSignificantDigits", 2],
  ["maximumSignificantDigits", 3],
  ["minimumIntegerDigits", 3],
  ["useGrouping", true, false],
];
function check(name, table, f) {
  const [where, how] = [locale(), options(table)];
  report(`${name} ${where} ${JSON.stringify(how)}`, () => f(where, how));
}
for (let i = 0; i < 200; i++) {
  const [x, date] = [
    pick(below(9), -below(1e7) / 64, below(1e4), NaN, -0, 1e21),
    new Date(below(1e7) * pick(2e5, -1e5)),
  ];
  const [a, b] = [0, 1].map(() => text(4, "a", "A", "ä", "z", "10", "9", "-"));
  check("number", NUMBER, (l, o) => [x.toLocaleString(l, o), new Intl.NumberFormat(l, o).format(x)]);
  check("money", NUMBER.slice(3), (l, o) =>
    [x].map(Intl.NumberFormat(l, { ...o, style: "currency", currency: pick("USD", "KRW", "CHF") }).format),
  );
  check("date", DATE, (l, o) => [
    date.toLocaleString(l, o),
    date.toLocaleDateString(l, o),
    date.toLocaleTimeString(l, o),
    new Intl.DateTimeFormat(l, o).formatToParts(date),
  ]);
  check(
    "style",
    [
      ["dateStyle", ...STYLE],
      ["timeStyle", ...STYLE],
    ],
    (l, o) => new Intl.DateTimeFormat(l, o).format(+date),
  );
  check(
    "order",
    [
      ["numeric", true],
      ["sensitivity", "base", "accent", "case"],
      ["caseFirst", "upper", "lower"],
      ["ignorePunctuation", true, false],
    ],
    (l, o) => [a.localeCompare(b, l, o), new Intl.Collator("en", { numeric: true }).compare(a, b)],
  );
  check("plural", [["type", "ordinal"]], (l, o) => new Intl.PluralRules(l, o).select(below(50) / 2));
  check(
    "list",
    [
      ["type", "disjunction", "unit"],
      ["style", ...WIDTH],
    ],
    (l, o) => new Intl.ListFormat(l, o).format([a, b, "c"].slice(below(4))),
  );
  check(
    "relative",
    [
      ["numeric", "auto"],
      ["style", ...WIDTH],
    ],
    (l, o) => new Intl.RelativeTimeFormat(l, o).format(below(7) - 3, pick("day", "years")),
  );
  if (isWild)
    check("others", NUMBER, (l, o) => [
      new Intl.NumberFormat(l, o).formatToParts(x),
      new Intl.NumberFormat(l, o).resolvedOptions().locale,
      new Intl.NumberFormat(l).format("12"),
    ]);
}
report("zone", () => [Intl.DateTimeFormat().resolvedOptions(), `${new Intl.NumberFormat()}`]);
