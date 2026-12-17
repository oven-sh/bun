// bun compiled-text-fixture.js <case> [scale]
const scale = Number(process.argv[3] ?? 1);

function same(actual, expected, what) {
  if (actual !== expected) throw new Error(`${what}: ${actual} instead of ${expected}`);
}

function inThreads(count, fn) {
  const start = { ready: 0 };
  const run = id => {
    Atomics.add(start, "ready", 1);
    while (Atomics.load(start, "ready") < count);
    return fn(id);
  };
  return Array.from({ length: count }, (_, id) => new Thread(run, id)).map(thread => thread.join());
}

const words = ["alpha", "beta-gamma-delta-epsilon", "1234", "世界", "x".repeat(300), "\u{1f600}", "b", "eta"];
const narrow = words.filter(word => word < "Ā").join(" ");
const wide = words.join(" ");

// Each makes a new string that has not been resolved.
const makers = [
  w => w[0] + w[1],
  w => w[6] + w[7],
  w => w[2] + w[2],
  w => w[0] + w[3] + w[1],
  w => w[4] + w[1] + w[0] + w[4] + w[2],
  w => w[1] + (w[5] + w[4]),
  w => narrow.slice(0, w[0].length),
  w => narrow.slice(w[0].length, 200),
  w => wide.slice(0, w[0].length),
  w => wide.slice(w[0].length + 1, 30),
  w => wide.slice(w[0].length),
  w => wide.slice(1, 20) + narrow.slice(w[0].length, 60),
];

const keys = makers.map(make => [...make(words)].join(""));
const map = new Map(keys.map((key, i) => [key, i]));
const set = new Set(keys);
const table = Object.fromEntries(map);
const dynamic = new RegExp(["(\\w+)", "(\\w+)"].join("-"));

const readers = [
  s => s.length + s.charCodeAt(2) + s[1] + s.at(-1) + s.codePointAt(3),
  s => s === "alpha" || s === "beta" || s === "alphabeta-gamma-delta-epsilon",
  (s, key) => s === key,
  (s, key) => s < key + "a",
  s => s.localeCompare("b"),
  s => {
    switch (s) {
      case "alpha":
        return 1;
      case "beta":
        return 2;
      case "12341234":
        return 3;
      case "beta-gamma-delta-epsilon":
        return 4;
      default:
        return 5;
    }
  },
  s => s.startsWith("alp") + "" + s.endsWith("lon"),
  (s, key) => key.startsWith(s),
  s => s.indexOf("a") + ":" + s.lastIndexOf("eta") + s.includes("-"),
  s => s.slice(1, -1),
  s => s.substring(2, 4) === "ph",
  s => s + s,
  s => `<${s}|${s.length}>`,
  s => [s, "-", s].join(""),
  s => [s, 1.5, s].join() + ["世", s].join(),
  s => s.split("a").join(),
  s => s.split("a", 2).join() + s.split(/t/).join(),
  s => "a-b".replace(/-/, () => s) + "a-b-c".replace(/-/g, () => s),
  s => s.replace(/(l)(p)?(h)?(a)?/g, (all, l, p, h, a) => a + s),
  s => decodeURIComponent(encodeURIComponent(s.toWellFormed())),
  s => s.trim().padEnd(12, "."),
  s => s.toUpperCase(),
  s => s.replaceAll("a", "世"),
  s => Number(s) + "" + parseInt(s),
  s => JSON.stringify({ s }) + JSON.stringify(s),
  s => map.get(s),
  s => set.has(s),
  s => new Map().set(s, 1).size,
  s => table[s],
  s => s in table,
  s => table[s + ""] + "" + table["k" + s],
  s => Object.keys({ [s]: 1 })[0],
  s => keys.indexOf(s) + "" + keys.includes(s),
  (s, key) => ["", s].indexOf(key),
  s => /^[a-z]+$/.test(s),
  s => String(/(\w)(a)/.exec(s)),
  s => String(/.\p{L}/u.exec(s)),
  s => String(s.match(dynamic)),
  s => s.replace(/[aeiou]/g, "_") + s.search(/-/),
  s => {
    let hash = 0;
    for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) | 0;
    return hash;
  },
  s => {
    let text = "";
    for (let i = 0; i < 3; i++) text += s;
    return text;
  },
  s => [...s].length,
];

const resolvers = [s => s.normalize(), s => Reflect.has(table, s), s => map.has(s)];

const cases = {
  "a rope is read while another thread resolves it"() {
    const expected = readers.map(read => keys.map(key => read(key, key)));
    inThreads(2, id => {
      const slot = { text: "" };
      const resolver = new Thread(() => {
        for (let text, i = 0; (text = slot.text) !== null; i++) resolvers[(i >> 8) % resolvers.length](text);
      });
      const delay = { count: 0 };
      try {
        for (let round = id; round < 40 * scale; round += 2) {
          for (let r = 0; r < readers.length; r++) {
            for (let m = 0; m < makers.length; m++) {
              const text = (slot.text = makers[m](words));
              for (let i = round % 16; i--;) Atomics.add(delay, "count", 1);
              same(readers[r](text, keys[m]), expected[r][m], `reader ${r} of maker ${m}`);
            }
          }
        }
      } finally {
        slot.text = null;
        resolver.join();
      }
    });
  },

  "threads add to one growing text"() {
    for (let round = 0; round < 4 * scale; round++) {
      const shared = { text: "" };
      inThreads(4, id => {
        const letter = String.fromCharCode((round % 4 === 3 ? 0x4e00 : 97) + id);
        const piece = letter.repeat(8);
        for (let i = 0; i < 100; i++) {
          const own = { text: shared.text.length < 50000 ? shared.text : "" };
          const before = own.text.length;
          for (let j = 0; j < 80; j++) {
            shared.text = own.text += j % 4 ? piece : piece.slice(1) + letter;
            if (round % 2 && j % 3 === 0) same(own.text.charCodeAt(own.text.length - 1), letter.charCodeAt(0), "end");
          }
          same(own.text.slice(before), letter.repeat(640), "what was added");
        }
      });
    }
  },

  "threads match with one RegExp"() {
    const literal = /(\d+):(\w+)/;
    const patterns = [
      literal,
      new RegExp(literal.source + "$"),
      /(?<n>\d+):(\w+)/,
      /(\d+):(\p{L}+)/u,
      /(?<=^|\s)(\d+):(\w+)\b/d,
    ];
    const atom = new RegExp([":", "t"].join(""));
    const digits = /\d/g;
    const escapes = { ":": "&colon;", " ": "&nbsp;" };
    inThreads(4, id => {
      for (let i = 0; i < 300 * scale; i++) {
        const name = "t".repeat(id + 1);
        const text = `${i % 2 ? "世" : "x"} ${i}:${name}`;
        for (const pattern of patterns) {
          const match = pattern.exec(text);
          same(match[1] + match[2], i + name, "exec");
          same(RegExp.$2, name, "RegExp.$2");
          same(pattern.test(text), true, "test");
          same(RegExp.lastMatch, `${i}:${name}`, "RegExp.lastMatch");
          same(text.replace(pattern, "$2"), text[0] + " " + name, "replace");
          same(text.search(pattern), 2, "search");
        }
        same(literal.exec(text)[2], name, "held");
        same(/:(t+)/.test(text) && RegExp.$1, name, "literal");
        same(atom.exec(text).index, text.indexOf(":"), "atom");
        same(text.match(digits).join(""), String(i), "match");
        same(text.replace(digits, ""), `${text[0]} :${name}`, "remove");
        same(
          text.slice(1).replace(/[: ]/g, c => escapes[c]),
          `&nbsp;${i}&colon;${name}`,
          "lookup",
        );
        same([...text.matchAll(digits)].length, String(i).length, "matchAll");
      }
    });
  },

  "lastIndex and the pattern change under a match"() {
    // Once an object has been stored in its lastIndex, a RegExp no longer matches in the stubs.
    for (const last of [1, { valueOf: () => 1 }]) {
      const pattern = /(\w)(\w)/g;
      const junk = [0, 3, -7, 1e9, 2.5, "1", null, last];
      inThreads(3, id => {
        for (let i = 0; i < 3000 * scale; i++) {
          if (i % 3 === 0) pattern.lastIndex = junk[i % junk.length];
          if (!id) {
            if (i % 100 === 0) pattern.compile(i % 200 ? "(\\w)(\\w)" : "(\\w)((((\\w))))", "g");
            continue;
          }
          const match = pattern.exec("ab cd ef");
          if (!match) continue;
          same("ab cd ef".includes("ab cd ef".charAt(pattern.lastIndex)), true, "character at lastIndex");
          same(match[1] + match[2], match[0], "groups");
        }
      });
    }
  },

  "the thread that made a RegExp compiles it while others match"() {
    const sources = ["(?:beta)", "[b]eta", "beta", "be+ta", "b(e)ta"];
    const box = { patterns: [/beta/, /be+ta/, /beta/g, /be+ta/g], rounds: 0 };
    const replaced = narrow.replace("beta", "+");
    inThreads(4, id => {
      while (box.rounds < 100 * scale) {
        for (const pattern of box.patterns) {
          same(narrow.replace(pattern, "+"), replaced, pattern.source);
          same(narrow.match(pattern)[0], "beta", pattern.source);
          same("gamma".match(pattern), null, pattern.source);
        }
        if (id) continue;
        const padding = "(?:)".repeat(box.rounds++ >> 1);
        box.patterns = sources.map(source => new RegExp(source + padding, box.rounds & 1 ? "g" : ""));
      }
    });
  },

  "a RegExp turns out to be plain text after it was copied"() {
    // A long pattern with a quantifier is not analyzed before its first match.
    const source = "beta" + "z{0}".repeat(20 + process.argv.length);
    const box = { pattern: new RegExp(source), step: 0 };
    const thread = new Thread(() => {
      same(box.pattern.source, source, "source");
      for (box.step = 1; box.step < 2;);
      return narrow.replace(box.pattern, "+");
    });
    while (!box.step);
    same(box.pattern.test(narrow), true, "first match");
    box.step = 2;
    same(thread.join(), narrow.replace("beta", "+"), "replaced");
  },

  "fields leave their slots while JSON is written"() {
    const padding = Buffer.alloc(1500, "x").toString();
    const makeAll = () => Array.from({ length: 4 }, () => ({ early: words[0], padding, late: words[6] }));
    const box = { records: makeAll(), written: 0 };
    inThreads(2, id => {
      while (box.written < 5000 * scale) {
        if (id) {
          for (const record of JSON.parse(JSON.stringify(box.records)))
            same("early" in record && !("late" in record), false, "keys that the record never had");
          box.written++;
          continue;
        }
        const records = (box.records = makeAll());
        for (let i = 3; i; i--) {
          delete records[i].early;
          delete records[i].late;
        }
      }
    });
  },

  "a replacer changes the fields that come later"() {
    const box = {};
    const changes = [
      [record => (record.second = 5), '{"first":1,"second":5}'],
      [record => delete record.second, '{"first":1}'],
      [record => Object.defineProperty(record, "second", { get: () => 7 }), '{"first":1,"second":7}'],
      [record => Object.defineProperty(record, "second", { value: 8, writable: false }), '{"first":1,"second":8}'],
      [record => (record[words[0]] = 9), '{"first":1,"second":"b"}'],
    ];
    for (const [change, expected] of changes) {
      box.record = { first: 1, second: words[6] };
      const replacer = (key, value) => (key === "first" && new Thread(change, box.record).join(), value);
      same(JSON.stringify(box.record, replacer), expected, "changed record");
    }
  },

  "JSON of nested lists and records"() {
    const box = {};
    inThreads(2, id => {
      const point = (x, y) => ({ x, y });
      const withExtra = Object.assign(point(1, 2), { [words[0]]: [point(3, [])] });
      const lists = [[], [1, "a"], [0.5], ['"', point(1, 2)], ["世"], [1, , 2], [withExtra, withExtra, point(1, 2)]];
      for (const list of lists) {
        const value = (box.value = [point(id, 0), point(1, "s"), "s", point(list, withExtra), point(2, list), list]);
        const general = JSON.stringify(value, (_, member) => member);
        same(JSON.stringify(value), general, "nested");
      }
      const cycle = (box.value = point(0, []));
      cycle.y.push(cycle);
      let error;
      try {
        JSON.stringify(cycle);
      } catch (thrown) {
        error = thrown;
      }
      same(error?.name, "TypeError", "cycle");
    });
  },

  "nested lists are reversed while JSON is written"() {
    const texts = Array.from({ length: 40 }, (_, i) => String(100 + i));
    const all = texts.join();
    const tree = { id: 1, inner: { texts: [...texts], records: texts.map(text => ({ text })) }, rows: [[...texts]] };
    const state = { written: 0, isDone: false };
    inThreads(2, id => {
      if (!id) {
        for (let last = -1; !state.isDone; last = state.written) {
          // Whoever locks a list over and over keeps others from it.
          for (let n = 0; n < 100 && (n < 10 || state.written === last); n++) {
            tree.inner.texts.reverse();
            tree.inner.records.reverse();
            tree.rows[0].reverse();
          }
          while (!state.isDone && state.written === last);
        }
        return;
      }
      try {
        for (let i = 0; i < 1500 * scale; i++) {
          const { inner, rows } = JSON.parse(JSON.stringify(tree));
          state.written++;
          // What writes a tree like this has the lock of a list for as long as it writes it, and so has reverse().
          same(inner.texts.sort().join(), all, "texts");
          same(
            inner.records
              .map(record => record.text)
              .sort()
              .join(),
            all,
            "records",
          );
          same(rows[0].sort().join(), all, "row");
        }
      } finally {
        state.isDone = true;
      }
    });
  },

  "nested lists and records change while JSON is written"() {
    const leaf = id => ({ id, value: words[0], last: true });
    const leaves = () => [leaf(1), leaf(2), leaf(3)];
    const make = () => ({ leaf: leaf(0), leaves: leaves(), rows: [[1, 2], leaves(), ["a"]], dates: [new Date(0)] });
    const values = [1, 0.5, null, words[6], leaf(4), [1]];
    const allowed = new Set([...values, words[0], undefined].map(value => JSON.stringify(value)));
    const box = { tree: make(), written: 0 };
    // A toJSON() below the root leaves all of the text to the general stringifier.
    const roots = [() => box.tree, () => ({ toJSON: () => box.tree }), () => [{ toJSON: () => 0 }, box.tree]];
    inThreads(2, id => {
      for (let i = 0; box.written < 3000 * scale; i++) {
        if (id) {
          box.written++;
          JSON.parse(JSON.stringify(roots[i % roots.length]()), (key, value) => {
            if (key === "value") same(allowed.has(JSON.stringify(value)), true, `${value} was stored`);
            else if (typeof value === "number") same(value * 2, (value * 2) & 15, "number");
            return value;
          });
          continue;
        }
        const tree = i % 16 ? box.tree : (box.tree = make());
        const [numbers, records] = tree.rows;
        for (const value of values) tree.leaf.value = tree.leaves[1].value = records[0].value = value;
        numbers.push(i % 16 < 4 ? 3 : i % 16 < 8 ? 0.5 : "a");
        numbers.shift();
        records.unshift(leaf(5));
        records.length = 2;
        if (i % 16 === 8) tree.leaf[words[7]] = 6;
        if (i % 16 === 12) delete tree.leaves[2].last;
      }
    });
  },

  "threads parse and write JSON"() {
    const shared = { last: { id: 0, name: "n0", tags: [] } };
    inThreads(4, id => {
      for (let i = 0; i < 300 * scale; i++) {
        const text = `[{"id":${i},"name":"n${i}","tags":["a","世"]},{"id":1.5,"k${i % 50}":{"t${id}":null}}]`;
        const parsed = JSON.parse(text);
        same(JSON.stringify(parsed), text, "round trip");
        const other = Atomics.exchange(shared, "last", parsed[0]);
        same(other.name, "n" + other.id, "record of another thread");
        other.tags.push(id);
        same(JSON.parse(JSON.stringify(shared)).last.tags[0], "a", "shared");
      }
    });
  },
};

cases[process.argv[2]]();
console.log("ok");
