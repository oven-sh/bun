import { fresh, noisy, steps, table } from "./show.mjs";

const made = (source, flags) => new RegExp(fresh(source), flags);
const makers = [
  () => /a/,
  () => /a/g,
  () => /(?:)/g,
  () => /(?:)/gu,
  () => /a|(b)/gy,
  () => /(a)|(b)/g,
  () => /(\w)(\w)?(\w)?(\w)?/g,
  () => /(a)/dg,
  () => /(?<first>a)(b)?(?<last>c)?/,
  () => /(?<first>a)(b)?(?<__proto__>c)?/g,
  () => /(?<same>a)|(?<same>b)/g,
  () => /(?<same>a)|(?<same>b)/dy,
  () => made("(?:)|x", "gu"),
  () => made("(?<made>b+)|(?<x1>c)", "g"),
  ...[14, 15, 16].map(count => () => made("()".repeat(count - 1) + "(b)", "g")),
  () => made(Array.from({ length: 200 }, (_, n) => `(?<g${n}>a?)`).join(""), "g"),
];
const TEXTS = ["", "a", "b", "xabc ab a", "\u{1f600}a\u3042b"];

function named() {
  table(
    "exec",
    (make, text) => {
      const re = make();
      const found = [re.exec(text), re.lastIndex, re.exec(text), text.match(re)];
      return [...found.map(match => match?.groups && Object.getPrototypeOf(match.groups)), found[0]?.indices, ...found];
    },
    makers,
    TEXTS,
  );
}

function all() {
  table(
    "matchAll",
    (make, text, index) => {
      const re = Object.assign(make(), { lastIndex: index });
      return [...text.matchAll(re), re.lastIndex, RegExp.lastMatch];
    },
    makers,
    TEXTS,
    [0, 1, "2"],
  );
  const meddlers = [
    re => (re.lastIndex = 5),
    re => re.exec("bb"),
    re => re.compile("(?<c>c)", "g"),
    re => re.compile(re),
    re => (re.exec = () => null),
    re => Object.freeze(re),
    (re, matches) => steps.push(matches.next().value?.index),
    (re, matches) => (matches.more = 1),
    (re, matches) => steps.push([...matches].length),
  ];
  table(
    "meddled",
    meddle => {
      const [re, found] = [/(a)|b/g, []];
      const matches = "abc abc abc".matchAll(re);
      for (const match of matches) (found.push(match.index), meddle(re, matches));
      return [found, matches.next(), [...matches], String(matches)];
    },
    meddlers,
  );
  table("iterator", f => f("abc abc".matchAll(/a(b)/g)), [
    ([first]) => first,
    matches => Array.from(matches, match => match.index),
    matches => matches.map(match => match[1]).toArray(),
    matches => Reflect.ownKeys(matches),
    matches => [...Object.assign(matches, { next: () => ({ done: true }) })],
  ]);
}

function replacers() {
  table(
    "arguments",
    (make, text) => {
      const [re, calls] = [make(), []];
      const result = text.replace(re, function (...args) {
        return calls.push([this, ...args, RegExp.lastMatch, re.lastIndex]);
      });
      return [result, re.lastIndex, ...calls];
    },
    makers,
    TEXTS,
  );
  const results = ["", "$&", "\u3042", "-".repeat(3000), "+".repeat(9000), 1.5, undefined, 2n, noisy("r", 1, "text")];
  table(
    "results",
    (result, text) => [text.replace(/a/, () => result), text.replaceAll(/a/g, () => result)],
    [...results, Symbol()],
    TEXTS,
  );
  const callbacks = [
    String,
    Math.max,
    Array,
    ((...args) => args.join()).bind(null, 1, 2),
    new Proxy(() => {}, { apply: (f, self, args) => args.length }),
    text => text.replace(/./g, inner => `\u3042${inner.replace(/./, c => c + c)}`).slice(1),
    text => JSON.stringify([text, "\u3042"]).length + [text, 1].join(),
    (text, a, b, c, at) => (at > 1 ? null.x : text),
    text => {
      try {
        text.replace(/(?:)/g, (_, at) => (at ? null.x : "lost"));
      } catch {
        return "caught";
      }
    },
    function again(text) {
      return "a".replace(/a/g, again) + text;
    },
  ];
  table("callbacks", f => "xabc ab a!".replace(/(a)(b)?(c)?/g, f), callbacks);
  table("compiled", () => {
    const re = /a/g;
    return "abab".replace(re, text => (re.compile("(b)", "g"), (re.lastIndex = 3), text + text));
  });
  const long = (gap, count, unit) => `a${unit.repeat(gap)}`.repeat(count).replace(/a/g, (_, at) => at || "");
  table("long", (...args) => Bun.hash(long(...args)), [0, 1, 508, 513, 5000], [1, 2, 3, 3000], ["b", "\u3042"]);
  const callerOf = () => new Error().stack.split("\n")[2].trim().split(" ")[1];
  table("frames", () => ["a".replace(/a/, callerOf), "a".replaceAll(/a/g, callerOf)]);
  table("frame of a conversion", () => "a".replace(/a/g, () => ({ toString: callerOf })));
}

setTimeout(() => [named, all, replacers].forEach(f => f()));
