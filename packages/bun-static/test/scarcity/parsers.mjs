import { peak } from "./peak.mjs";

const sized = count => Math.ceil(count * process.argv[3]);
function bodyWithIndices(count) {
  const bytes = Buffer.alloc(16 * count);
  let at = bytes.write("{");
  for (let n = 0; n < count; n++) at += bytes.write(`"${n}":${n % 10},`, at);
  return new Response(bytes.subarray(0, at + bytes.write('"z":1}', at)));
}
function digest(text) {
  let hash = text.length;
  for (let n = 0; n < text.length; n++) hash = (hash * 31 + text.charCodeAt(n)) | 0;
  return hash;
}
function timeOf(f) {
  const start = process.cpuUsage();
  const { user, system } = f() && process.cpuUsage(start);
  return user + system;
}
const cases = {
  // JSON has no NaN.
  tokens: () => Bun.JSON5.parse("[" + "0,".repeat(sized(4e6)) + "NaN]").slice(-2),
  document: () => Bun.TOML.parse(`a = '${"\t".repeat(sized(4e7))}'`).a.length,
  pairs: () => Bun.YAML.parse("a: 0\n".repeat(sized(3e6))).a,
  async entries() {
    const headers = { "content-type": "application/x-www-form-urlencoded" };
    return [...(await new Response("a&".repeat(sized(2e7)), { headers }).formData())].length;
  },
  semicolons() {
    const text = "a=b" + ";".repeat(sized(2e7)) + "path=/c;secure";
    const [scan, parse] = [() => digest(text), () => Bun.Cookie.parse(text)].map(timeOf);
    return [String(Bun.Cookie.parse(text)).replaceAll(" ", ""), text.length < 1e7 || parse < 12 * scan];
  },
  normalForms() {
    const units = [
      "e\u0301",
      "a\u0301\u0323",
      "\u1100\u1161\u11a8",
      "\uff76\uff9e",
      "\u{1d160}",
      "\u0f73",
      "\ud800x",
      "\xe9",
    ];
    const texts = [...units, units.join("")].map(
      unit => "a" + unit.repeat(sized(2.2e6) / unit.length / (unit === "\u0f73" ? 1e3 : 1)),
    );
    return texts.map(text => ["NFC", "NFD", "NFKC", "NFKD"].map(form => digest(text.normalize(form))));
  },
  ligatures: () => digest("\ufdfa".repeat(sized(4e6)).normalize("NFKD")),
  async merged() {
    const copy = Object.assign({}, await bodyWithIndices(sized(4e6)).json());
    return [copy[17], copy.z, copy.y];
  },
  values: async () => Object.values(await bodyWithIndices(sized(3e6)).json()).slice(-3),
  // Names behind many ascending indices.
  trailing() {
    const found = [];
    for (const names of [1, 8, 9])
      for (let change = 0; change < 5; change++) {
        const [o, count] = [{}, sized(3e5)];
        for (let n = 0; n < count; n++) o[change ? 3 * n : n] = n;
        for (let n = 0; n < names; n++) o["name" + n] = n;
        if (change === 2) o[3 * count] = o[4] = 5;
        if (change === 3) (delete o.name0, delete o[3]);
        if (change === 4) (delete o["name" + (names - 1)], (o[3 * count] = o.name0 = 7));
        const keys = [
          0,
          3,
          4,
          count - 1,
          3 * count - 3,
          3 * count,
          "name0",
          "name" + (names - 1),
          "name" + names,
          "03",
        ];
        for (const x of [o, { ...o }])
          found.push(
            keys.map(key => x[key]),
            Object.keys(x).slice(-11),
          );
      }
    return digest(found.join());
  },
};
console.log(`${await cases[process.argv[2]]()}`, peak());
