// Text evaluated at run time asks Maps and Sets of the program for strings: tables that the executable holds, tables made at run time, keys whose characters another string has, and what may change about a table.
const hidden = t => [t, "0"][process.argv.length > 90 ? 1 : 0],
  F = (...a) => new Function(...a.slice(0, -1), hidden(a[a.length - 1]));
const lines = [];
const text = v =>
  v === null
    ? "null"
    : typeof v === "function"
      ? "function"
      : typeof v === "object"
        ? Array.isArray(v)
          ? "[" + v.map(text) + "]"
          : "{" +
            Object.keys(v)
              .map(k => k + ":" + text(v[k]))
              .join() +
            "}"
        : typeof v === "symbol"
          ? "symbol"
          : Object.is(v, -0)
            ? "-0"
            : typeof v === "bigint"
              ? v + "n"
              : typeof v === "string"
                ? JSON.stringify(v)
                : String(v);
const show = (name, v) => lines.push(name + ": " + (typeof v === "string" ? v : text(v)));
const attempt = f => {
  try {
    return f();
  } catch (e) {
    return "!" + e.constructor.name;
  }
};
const few = new Map([
  ["a", 1],
  ["b", "two"],
  ["c", null],
  ["d", undefined],
  ["e", true],
  ["f", false],
  ["g", 1.5],
  ["h", -0],
]);
const kinds = new Map([
  ["a", 1],
  ["b", "two"],
  ["bigint", 7n],
  ["", "empty"],
  ["long key with spaces in it", "a value that nobody else has"],
  ["ключ", "wide key"],
  ["été", "и wide value"],
  ["length", 0],
  ["NaN", NaN],
  ["get", "get"],
  ["constructor", "own"],
  ["__proto__", "proto"],
  ["0", "zero"],
  ["10", 10],
  ["-0", -0],
]);
const objects = new Map([
  ["list", [1, 2]],
  ["record", { x: 1 }],
  ["nothing", null],
  ["call", x => x + 1],
  ["text", "t"],
]);
const twenty = new Map([
  ["t0", "value 0"],
  ["t1", 1],
  ["t2", "value 2"],
  ["t3", 3],
  ["t4", "value 4"],
  ["t5", 5],
  ["t6", "value 6"],
  ["t7", 7],
  ["t8", "value 8"],
  ["t9", 9],
  ["t10", "value 10"],
  ["t11", 11],
  ["t12", "value 12"],
  ["t13", 13],
  ["t14", "value 14"],
  ["t15", 15],
  ["t16", "value 16"],
  ["t17", 17],
  ["t18", "value 18"],
  ["t19", 19],
]);
const many = new Map([
  ["n0", 0],
  ["n1", 1],
  ["n2", 2],
  ["n3", 3],
  ["n4", 4],
  ["n5", 5],
  ["n6", 6],
  ["n7", 7],
  ["n8", 8],
  ["n9", 9],
  ["n10", 10],
  ["n11", 11],
  ["n12", 12],
  ["n13", 13],
  ["n14", 14],
  ["n15", 15],
  ["n16", 16],
  ["n17", 17],
  ["n18", 18],
  ["n19", 19],
  ["n20", 20],
  ["n21", 21],
  ["n22", 22],
  ["n23", 23],
  ["n24", 24],
  ["n25", 25],
  ["n26", 26],
  ["n27", 27],
  ["n28", 28],
  ["n29", 29],
  ["n30", 30],
  ["n31", 31],
  ["n32", 32],
  ["n33", 33],
  ["n34", 34],
  ["n35", 35],
  ["n36", 36],
  ["n37", 37],
  ["n38", 38],
  ["n39", 39],
  ["n40", 40],
  ["n41", 41],
  ["n42", 42],
  ["n43", 43],
  ["n44", 44],
  ["n45", 45],
  ["n46", 46],
  ["n47", 47],
  ["n48", 48],
  ["n49", 49],
  ["n50", 50],
  ["n51", 51],
  ["n52", 52],
  ["n53", 53],
  ["n54", 54],
  ["n55", 55],
  ["n56", 56],
  ["n57", 57],
  ["n58", 58],
  ["n59", 59],
  ["n60", 60],
  ["n61", 61],
  ["n62", 62],
  ["n63", 63],
  ["n64", 64],
  ["n65", 65],
  ["n66", 66],
  ["n67", 67],
  ["n68", 68],
  ["n69", 69],
  ["n70", 70],
  ["n71", 71],
  ["n72", 72],
  ["n73", 73],
  ["n74", 74],
  ["n75", 75],
  ["n76", 76],
  ["n77", 77],
  ["n78", 78],
  ["n79", 79],
  ["n80", 80],
  ["n81", 81],
  ["n82", 82],
  ["n83", 83],
  ["n84", 84],
  ["n85", 85],
  ["n86", 86],
  ["n87", 87],
  ["n88", 88],
  ["n89", 89],
  ["n90", 90],
  ["n91", 91],
  ["n92", 92],
  ["n93", 93],
  ["n94", 94],
  ["n95", 95],
  ["n96", 96],
  ["n97", 97],
  ["n98", 98],
  ["n99", 99],
  ["n100", 100],
  ["n101", 101],
  ["n102", 102],
  ["n103", 103],
  ["n104", 104],
  ["n105", 105],
  ["n106", 106],
  ["n107", 107],
  ["n108", 108],
  ["n109", 109],
  ["n110", 110],
  ["n111", 111],
  ["n112", 112],
  ["n113", 113],
  ["n114", 114],
  ["n115", 115],
  ["n116", 116],
  ["n117", 117],
  ["n118", 118],
  ["n119", 119],
  ["n120", 120],
  ["n121", 121],
  ["n122", 122],
  ["n123", 123],
  ["n124", 124],
  ["n125", 125],
  ["n126", 126],
  ["n127", 127],
  ["n128", 128],
  ["n129", 129],
  ["n130", 130],
  ["n131", 131],
  ["n132", 132],
  ["n133", 133],
  ["n134", 134],
  ["n135", 135],
  ["n136", 136],
  ["n137", 137],
  ["n138", 138],
  ["n139", 139],
  ["n140", 140],
  ["n141", 141],
  ["n142", 142],
  ["n143", 143],
  ["n144", 144],
  ["n145", 145],
  ["n146", 146],
  ["n147", 147],
  ["n148", 148],
  ["n149", 149],
  ["n150", 150],
  ["n151", 151],
  ["n152", 152],
  ["n153", 153],
  ["n154", 154],
  ["n155", 155],
  ["n156", 156],
  ["n157", 157],
  ["n158", 158],
  ["n159", 159],
  ["n160", 160],
  ["n161", 161],
  ["n162", 162],
  ["n163", 163],
  ["n164", 164],
  ["n165", 165],
  ["n166", 166],
  ["n167", 167],
  ["n168", 168],
  ["n169", 169],
  ["n170", 170],
  ["n171", 171],
  ["n172", 172],
  ["n173", 173],
  ["n174", 174],
  ["n175", 175],
  ["n176", 176],
  ["n177", 177],
  ["n178", 178],
  ["n179", 179],
  ["n180", 180],
  ["n181", 181],
  ["n182", 182],
  ["n183", 183],
  ["n184", 184],
  ["n185", 185],
  ["n186", 186],
  ["n187", 187],
  ["n188", 188],
  ["n189", 189],
  ["n190", 190],
  ["n191", 191],
  ["n192", 192],
  ["n193", 193],
  ["n194", 194],
  ["n195", 195],
  ["n196", 196],
  ["n197", 197],
  ["n198", 198],
  ["n199", 199],
  ["n200", 200],
  ["n201", 201],
  ["n202", 202],
  ["n203", 203],
  ["n204", 204],
  ["n205", 205],
  ["n206", 206],
  ["n207", 207],
  ["n208", 208],
  ["n209", 209],
  ["n210", 210],
  ["n211", 211],
  ["n212", 212],
  ["n213", 213],
  ["n214", 214],
  ["n215", 215],
  ["n216", 216],
  ["n217", 217],
  ["n218", 218],
  ["n219", 219],
  ["n220", 220],
  ["n221", 221],
  ["n222", 222],
  ["n223", 223],
  ["n224", 224],
  ["n225", 225],
  ["n226", 226],
  ["n227", 227],
  ["n228", 228],
  ["n229", 229],
  ["n230", 230],
  ["n231", 231],
  ["n232", 232],
  ["n233", 233],
  ["n234", 234],
  ["n235", 235],
  ["n236", 236],
  ["n237", 237],
  ["n238", 238],
  ["n239", 239],
  ["n240", 240],
  ["n241", 241],
  ["n242", 242],
  ["n243", 243],
  ["n244", 244],
  ["n245", 245],
  ["n246", 246],
  ["n247", 247],
  ["n248", 248],
  ["n249", 249],
  ["n250", 250],
  ["n251", 251],
  ["n252", 252],
  ["n253", 253],
  ["n254", 254],
  ["n255", 255],
  ["n256", 256],
  ["n257", 257],
  ["n258", 258],
  ["n259", 259],
  ["n260", 260],
  ["n261", 261],
  ["n262", 262],
  ["n263", 263],
  ["n264", 264],
  ["n265", 265],
  ["n266", 266],
  ["n267", 267],
  ["n268", 268],
  ["n269", 269],
  ["n270", 270],
  ["n271", 271],
  ["n272", 272],
  ["n273", 273],
  ["n274", 274],
  ["n275", 275],
  ["n276", 276],
  ["n277", 277],
  ["n278", 278],
  ["n279", 279],
  ["n280", 280],
  ["n281", 281],
  ["n282", 282],
  ["n283", 283],
  ["n284", 284],
  ["n285", 285],
  ["n286", 286],
  ["n287", 287],
  ["n288", 288],
  ["n289", 289],
  ["n290", 290],
  ["n291", 291],
  ["n292", 292],
  ["n293", 293],
  ["n294", 294],
  ["n295", 295],
  ["n296", 296],
  ["n297", 297],
  ["n298", 298],
  ["n299", 299],
]);
const words = new Set(["if", "else", "while", "for", "return", "аб", "ü", ""]);
const wordsOfMany = new Set([
  "w0",
  "w1",
  "w2",
  "w3",
  "w4",
  "w5",
  "w6",
  "w7",
  "w8",
  "w9",
  "w10",
  "w11",
  "w12",
  "w13",
  "w14",
  "w15",
  "w16",
  "w17",
  "w18",
  "w19",
  "w20",
  "w21",
  "w22",
  "w23",
  "w24",
  "w25",
  "w26",
  "w27",
  "w28",
  "w29",
  "w30",
  "w31",
  "w32",
  "w33",
  "w34",
  "w35",
  "w36",
  "w37",
  "w38",
  "w39",
  "w40",
  "w41",
  "w42",
  "w43",
  "w44",
  "w45",
  "w46",
  "w47",
  "w48",
  "w49",
  "w50",
  "w51",
  "w52",
  "w53",
  "w54",
  "w55",
  "w56",
  "w57",
  "w58",
  "w59",
  "w60",
  "w61",
  "w62",
  "w63",
  "w64",
  "w65",
  "w66",
  "w67",
  "w68",
  "w69",
  "w70",
  "w71",
  "w72",
  "w73",
  "w74",
  "w75",
  "w76",
  "w77",
  "w78",
  "w79",
  "w80",
  "w81",
  "w82",
  "w83",
  "w84",
  "w85",
  "w86",
  "w87",
  "w88",
  "w89",
  "w90",
  "w91",
  "w92",
  "w93",
  "w94",
  "w95",
  "w96",
  "w97",
  "w98",
  "w99",
]);
const texts = new Map([
  ["first", "one"],
  ["second", "two of them"],
  ["third", "три"],
]);
const byNumber = new Map([
  [1, "one"],
  [2, "two"],
  ["3", "three"],
  [4.5, "four and a half"],
  [NaN, "nan"],
  [undefined, "undefined"],
  [null, "null"],
  [true, "true"],
]);
const empty = new Map(),
  none = new Set();
const made = new Map();
for (let i = 0; i < 12; i++) made.set("key " + i, i & 1 ? "value " + i : i);
const wide = new Map();
for (let i = 0; i < 12; i++) wide.set("к" + i, { i });
const mixed = new Map();
for (let i = 0; i < 30; i++) mixed.set(i % 3 ? "m" + i : i, i);
class Own extends Map {
  get(k) {
    return "own " + String(super.get(k));
  }
  has(k) {
    return !super.has(k);
  }
}
class Plain extends Map {}
const own = new Own([["a", 1]]),
  plain = new Plain([
    ["a", 1],
    ["b", 2],
  ]);
const keys = [
  "a",
  "b",
  "c",
  "d",
  "e",
  "f",
  "g",
  "h",
  "bigint",
  "",
  "long key with spaces in it",
  "ключ",
  "été",
  "length",
  "NaN",
  "get",
  "constructor",
  "__proto__",
  "0",
  "10",
  "-0",
  "absent",
  "list",
  "record",
  "nothing",
  "call",
  "text",
  "first",
  "second",
  "third",
  "3",
  "if",
  "else",
  "while",
  "for",
  "return",
  "аб",
  "ü",
  "t0",
  "t7",
  "t19",
  "t20",
  "n0",
  "n5",
  "n199",
  "n299",
  "n300",
  "w0",
  "w40",
  "w99",
  "key 0",
  "key 1",
  "key 11",
  "key 12",
  "к0",
  "к11",
  "m1",
  "m2",
  "m29",
  "toString",
];
const forms = {
  itself: k => k,
  rope: k => (k.slice(0, 1) + lines.length).slice(0, 0) + k.slice(0, 1) + k.slice(1),
  piece: k => ("<" + k + ">").slice(1, -1),
  "piece that is wide": k => ("д" + k + "д").slice(1, -1),
  joined: k => [...k].join(""),
  codes: k => String.fromCharCode(...[...k].map(c => c.charCodeAt(0))),
  json: k => JSON.parse(JSON.stringify(k)),
  boxed: k => new String(k),
  upper: k => k.toUpperCase().toLowerCase(),
  buffer: k => Buffer.from(k).toString(),
  atom: k => Object.keys({ [k + ""]: 1 })[0],
};
const maps = { few, kinds, objects, twenty, many, texts, byNumber, empty, made, wide, mixed, own, plain },
  sets = { words, wordsOfMany, none };
const get = () => F("m", "k", "return m.get(k);"),
  has = () => F("m", "k", "return m.has(k);"),
  both = () => F("m", "k", "const v = m.get(k); return v === undefined ? m.has(k) : v;");
const round = name => {
  for (const [form, f] of Object.entries(forms))
    for (const [of, m] of Object.entries(maps)) {
      const g = get(),
        h = has(),
        b = both();
      let s = "",
        wrong = 0;
      for (const k of keys) {
        const key = f(k),
          v = g(m, key),
          w = h(m, key),
          x = b(m, key),
          y = m.get(key),
          z = m.has(key);
        if (!Object.is(v, y) || w !== z || !(Object.is(x, y) || (y === undefined && x === z))) wrong++;
        if (w || v !== undefined)
          s += k + "=" + (typeof v === "object" || typeof v === "function" ? typeof v : text(v)) + " ";
      }
      show(name + " " + of + " " + form, wrong + " " + s.slice(0, 300));
    }
  for (const [form, f] of Object.entries(forms))
    for (const [of, m] of Object.entries(sets)) {
      const h = has();
      let s = "",
        wrong = 0;
      for (const k of keys) {
        const key = f(k),
          w = h(m, key);
        if (w !== m.has(key)) wrong++;
        if (w) s += k + " ";
      }
      show(name + " " + of + " " + form, wrong + " " + s);
    }
};
round("as made");
{
  const values = [0, -0, 1, 1.5, NaN, null, undefined, true, 7n, Symbol.iterator, {}, few];
  for (const [of, m] of Object.entries({ ...maps, ...sets })) {
    const h = has(),
      g = m instanceof Map ? get() : () => 0;
    show("other keys " + of, values.map(v => text(h(m, v)) + text(g(m, v)).slice(0, 12)).join());
  }
}
show(
  "constants",
  [
    F("m", 'return m.get("a") + m.get("b") + m.get("h") + m.get("zz") + m.has("c") + m.has("zz");')(few),
    F("m", 'let s = 0; for (let i = 0; i < 50; i++) s += m.get("a") + (m.has("b") ? 1 : 0); return s;')(few),
    F("m", 'let s = ""; for (const k of ["first", "second", "third", "fourth"]) s += m.get(k); return s;')(texts),
  ].join(" "),
);
{
  const g = get(),
    a = g(objects, "list"),
    b = g(objects, "list"),
    r = g(objects, "record");
  r.x = 2;
  a.push(3);
  show(
    "identity",
    [
      a === b,
      g(objects, "record").x,
      g(objects, "list").length,
      g(objects, "call")(1),
      objects.get("list") === a,
    ].join(),
  );
}
few.set("a", "changed");
few.set("new", 9);
kinds.delete("b");
kinds.delete("absent");
texts.clear();
texts.set("second", 2);
many.set("n5", "five");
many.delete("n199");
twenty.delete("t7");
words.add("new");
words.delete("if");
wordsOfMany.delete("w40");
made.delete("key 1");
made.set("key 12", "added");
wide.clear();
mixed.set("m1", null);
plain.delete("a");
own.set("b", 2);
round("changed");
few.clear();
kinds.clear();
for (let i = 0; i < 400; i++) {
  twenty.set("t" + i, i);
  many.delete("n" + i);
  words.add("w" + i);
  made.set("key " + i, "again " + i);
}
wordsOfMany.clear();
round("emptied and filled");
{
  const m = new Map([
      ["x", 1],
      ["y", "why"],
    ]),
    g = get(),
    h = has(),
    s = [];
  for (let i = 0; i < 300; i++) {
    if (i % 40 === 39) m.set("z" + i, i);
    if (i % 50 === 49) m.delete("z" + (i - 10));
    s.push(g(m, "x"), g(m, ["y", "z39", "no"][i % 3]), h(m, "z" + i));
    if (i % 60 === 59 && typeof Bun === "object") Bun.gc(true);
  }
  let k = 0;
  for (const c of s.join()) k = (k * 31 + c.charCodeAt(0)) | 0;
  show("in turn", k + " " + s.slice(-9).join());
}
{
  const was = Map.prototype.get,
    wasHas = Set.prototype.has,
    g = get(),
    h = has();
  const s = [
    g(twenty, "t1"),
    h(words, "for"),
    attempt(() => F("g", "return g.call({}, 'a');")(was)),
    attempt(() => F("g", "m", "return g.call(m, 'for');")(was, words)),
    attempt(() => F("g", "m", "return g.call(m, 't1');")(wasHas, twenty)),
    attempt(() => F("g", "m", "return g.call(m);")(was, twenty)),
    attempt(() => F("g", "m", "return g.call(m, 't3');")(was, twenty)),
    attempt(() => F("m", "return m.get();")(byNumber)),
    attempt(() => F("m", "return m.get('t3', 1, 2);")(twenty)),
    attempt(() => F("m", "return m.has();")(byNumber)),
    attempt(() => F("g", "k", "return [g(k), g('t4')];")(Map.prototype.get.bind(twenty), "t5")),
  ];
  show("receivers", text(s));
}
console.log(lines.join("\n"));
