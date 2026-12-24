import { peak } from "./peak.mjs";

const sized = count => Math.ceil(count * process.argv[3]);
const times = (length, make) => Array.from({ length }, (_, n) => make(n));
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
  returns: () => Bun.JSONC.parse(`["${"\\r\\b\\f".repeat(sized(8e6))}"]`)[0].length,
  controls: () => Bun.JSON5.parse(`"${"\x01".repeat(sized(3e7))}"`).length,
  // As one string, the result would take two bytes for each character.
  wide: () => Bun.YAML.parse(`- €\n- &a ${"x".repeat(1e4)}\n` + "- *a\n".repeat(sized(3e4))).length,
  // JSON has no NaN.
  scalars() {
    const texts = ["a", "é", "€", "\\ud800", "\\0", "\ufeff"].flatMap(unit =>
      [1, 50, 300].map(n => `"${unit.repeat(n)}"`),
    );
    const items = [...texts, "0.5", "-0", "1e300", "-Infinity", "null", "true", "7"];
    const list = Bun.JSON5.parse(`[NaN,${`${items},{${texts[2]}:${texts[7]}},`.repeat(sized(5000))}]`);
    return digest(list.map(x => (typeof x === "number" ? 1 / x : JSON.stringify(x))).join());
  },
  encodings() {
    const found = [];
    for (const unit of ["é", "ÿ", "€", "😀", "\ud83d", "\ude00", "\ude00\ud83d", "€a".slice(1)])
      for (const length of [1, 240, 250, 256, 5000])
        for (const text of [unit.repeat(length), unit + "a".repeat(length), "a".repeat(length) + unit])
          found.push(Bun.JSON5.parse(`"${text}"`), Bun.TOML.parse(`a = "${text}"`).a, Bun.YAML.parse(text));
    return digest(found.join());
  },
  attribute() {
    const text = `a=b;c=${"d".repeat(sized(2e7))};;x;secure`;
    const { secure } = Bun.Cookie.parse(text);
    const [scan, parse] = [() => digest(text), () => Bun.Cookie.parse(text)].map(f => Math.min(timeOf(f), timeOf(f)));
    return [secure, text.length < 1e7 || parse < 1.5 * scan];
  },
  // The engine has other uses for some keys of a huge record, and meets all of them again.
  async atoms() {
    const keys = times(200 + sized(4e5), n => (n % 7 ? "_" : "ω") + n.toString(36));
    const some = keys.filter((_, n) => n % 50 === 3);
    const kept = Bun.XML.parse(`<a>${some.map(key => `<${key}>${key}</${key}>`).join("")}</a>`).a;
    const text = `[{"":0,"length":1,${keys.map((key, n) => `"${key}":${n}`)},"last":{"_1":2}},{"_2":3}]`;
    const found = [];
    for (let round = keys.length < 1000 ? 12 : 3; round--;) {
      const list = await new Response(text).json();
      found.push(JSON.stringify(list) === text, list[0]._5a, some.filter(key => kept[key] === key).length);
      Bun.gc(true);
    }
    return found;
  },
  async gaps() {
    const found = [];
    for (const value of ["0", "0.5", "null", '{"3":""}'])
      for (const keys of [[0], [404, 2], [999, "a", 0], [5000, 1], [1e8, 1], [2 ** 32 - 1, 2 ** 32 - 2, 3]])
        found.push(await new Response(`{${keys.map(key => `"${key}":${value}`)}}`).json());
    return JSON.stringify(found);
  },
};
console.log(`${await cases[process.argv[2]]()}`, peak());
