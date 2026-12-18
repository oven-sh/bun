// process.env, addresses, query strings, versions, data formats and marks.

import net from "node:net";
import querystring from "node:querystring";
import url from "node:url";
import {
  call,
  chance,
  cut,
  damage,
  int,
  junk,
  main,
  odd,
  one,
  pick,
  rarely,
  some,
  steps,
  text,
  times,
  view,
} from "./kit.js";

const soup = (n, ...words) => times(int(n), () => pick(...words)).join("");
const v4 = () => times(rarely(4, 3, 5), () => rarely(pick(0, 1, 10, 127, 255), 256, "01", "", "1 ")).join(".");
const v6 = () =>
  pick(
    `::ffff:${v4()}`,
    "::1",
    "::",
    `fe80::${int(9)}${rarely("", "%lo", "%")}`,
    soup(16, ":", ":", "0", "fF", "1234"),
    times(8, () => int(3)).join(":"),
  );
const address = (isOld = chance(0.5)) =>
  isOld
    ? [odd(`${pick(10, 127)}.0.${int(2)}.${int(4)}`, v4()), pick("ipv4", undefined)]
    : [odd(pick(`::ffff:10.0.0.${int(4)}`, `fe80::${int(4)}`, "::1", "::ffff:a00:1"), v6()), rarely("ipv6", "IPv6")];
const version = () =>
  `${rarely("", "v", " ")}${int(3)}.${int(3)}.${odd(int(3), "x", "")}${rarely("", "-a.1", "-2", "+b", "-é")}`;
const scalar = () =>
  pick(
    0,
    -0,
    1.5,
    1e21,
    NaN,
    -Infinity,
    true,
    null,
    undefined,
    "",
    "a",
    "true",
    "1",
    "0x1",
    "~",
    "a: b",
    " a",
    "a #b",
    "- a",
    "é",
    "no",
    "1e3",
    ".5",
    "---",
    "[",
    "a,b",
    "'",
    '"',
    "\\",
    "\x85",
    "\u2028",
    "<<",
    text(int(6)),
    soup(4, ..."-+.0e1_:?!&*|>%@ \t\x7fox"),
  );
const tree = depth =>
  depth
    ? one([
        scalar,
        () => times(int(3), () => tree(depth - 1)),
        () => Object.fromEntries(times(int(3), () => [scalar(), tree(depth - 1)])),
        (x = tree(depth - 1)) => odd([x], [x, x], new Date(0), Object(x)),
      ])
    : scalar();
const yaml = () =>
  times(
    int(5),
    () =>
      pick("a", "b", "1", "__proto__", "~", "'q'", "1.0", "[x]", "<<") +
      ": " +
      pick(
        "1",
        "-0",
        ".inf",
        ".nan",
        "0o7",
        "é😀",
        "[1, {c: ~}]",
        "|\n  x\n  y",
        ">-\n  x",
        '"\\ud83d\\n"',
        "&r {z: 1}",
        odd("x", "*r"),
        "\n  - 1\n  - k: v",
        "!!str 1",
        "",
        "1\n---",
      ),
  ).join("\n");
const lines = () =>
  times(int(4), () => odd(JSON.stringify(tree(2)) ?? "", "{", "1 2", "\ufeff1", "[1,\n2]", "x")).join(
    rarely("\n", "\r\n", "\n \n"),
  ) + pick("", "\n", '\n{"a');
main(async () => {
  const list = new net.BlockList();
  const variable = () => rarely("FUZZ_A", "FUZZ_é", "FUZZ_=", "7", "FUZZ_\0b");
  for (const _ of steps(10))
    one({
      set: () =>
        call("env.set", (k, v) => ((process.env[k] = v), process.env[k]), variable(), pick(scalar(), [1], "a\0b")),
      unset: () => call("env.delete", k => [delete process.env[k], k in process.env], variable()),
      env: () => call("env", () => Object.entries(process.env).filter(([k]) => /^(FUZZ|\d|$)/.test(k))),
      ip: () => call("isIP", x => [net.isIP(x), net.isIPv4(x), net.isIPv6(x)], junk(pick(v4(), v6()))),
      block: ([a, family] = address()) =>
        one([
          () => call("addAddress", (...x) => list.addAddress(...x), a, family),
          () =>
            call(
              "addSubnet",
              (...x) => list.addSubnet(...x),
              a,
              odd(a.includes(":") ? pick(0, 64, 96, 104, 127, 128) : pick(0, 8, 31, 32), 200, -1),
              family,
            ),
          () => call("addRange", (...x) => list.addRange(...x), a, odd(a.replace(/\w+$/, "9"), address()[0]), family),
        ]),
      check: () =>
        call(
          "check",
          (...x) => [list.check(...x), list.rules],
          ...rarely(address(), [v4()], [v6(), "ipv6"], [address()[0]]),
        ),
      query: () =>
        call(
          "querystring",
          s => [querystring.parse(s), querystring.stringify(querystring.parse(s))],
          soup(12, "a", "=", "&", "%", "%41", "%e3%81", "+", "é", "__proto__"),
        ),
      legacy: () =>
        call(
          "url.parse",
          s => url.format(url.parse(s)),
          soup(10, "http://", "a", "é", ".", "/", "?", "#", "@", "\\", " ", "xn--"),
        ),
      order: () => call("semver.order", (a, b) => Bun.semver.order(a, b), junk(version()), version()),
      range: () =>
        call(
          "semver.satisfies",
          (a, b) => Bun.semver.satisfies(a, b),
          junk(version()),
          times(int(3), () => pick("", "^", "~", ">=", "<") + version()).join(pick(" ", " || ", " - ")),
        ),
      read: () =>
        call(
          "YAML.parse",
          s => Bun.YAML.parse(s),
          junk(odd(yaml(), `${damage(Buffer.from(yaml()))}`, Buffer.from(yaml()))),
        ),
      write: () =>
        call(
          "YAML.stringify",
          (...a) => Bun.YAML.stringify(...a),
          tree(3),
          null,
          junk(pick(undefined, 2, 2, 4, 11, "\t")),
        ),
      lines: (s = lines()) => call("JSONL.parse", x => Bun.JSONL.parse(x), pick(s, Buffer.from(s))),
      chunk: (s = lines()) =>
        call(
          "JSONL.parseChunk",
          (...a) => Bun.JSONL.parseChunk(...a),
          pick(s, Buffer.from(s), odd(Buffer.from(`\ufeff${s}`), damage(Buffer.from(s)))),
          ...rarely([], [int(4)], [0, int(20)]),
        ),
      which: () =>
        call(
          "which",
          (...a) => Bun.which(...a),
          junk(pick("sh", "/bin/sh", "./sh", "bin/sh", "", "nope", "/bin", "../bin/sh", "sh/", "sh\0")),
          ...cut(
            0,
            some({ PATH: pick("", "/bin/", ":/bin", "bin", "/nope:/usr/bin", "."), cwd: pick("/", "/bin", "/usr/") }),
          ),
        ),
      mark: () =>
        call("mark", (...a) => performance.mark(...a).toJSON(), junk(pick("a", "b")), {
          startTime: odd(int(9), -1, "1"),
          ...some({ detail: tree(1) }),
        }),
      measure: () =>
        call(
          "measure",
          (...a) => performance.measure(...a).toJSON(),
          "m",
          pick(
            { start: odd(1, "a"), end: odd(5, "b", -1) },
            { start: 2, duration: 3 },
            { end: 7, duration: 3 },
            { end: 4 },
          ),
        ),
      entries: () =>
        call(
          "entries",
          n =>
            [performance.getEntriesByType("mark"), performance.getEntriesByName(n)].map(l => l.map(e => e.startTime)),
          pick("a", "m"),
        ),
    });
  (performance.clearMarks(), performance.clearMeasures());
  for (const key of Object.keys(process.env)) if (/^(FUZZ|\d|$)/.test(key)) delete process.env[key];
});
