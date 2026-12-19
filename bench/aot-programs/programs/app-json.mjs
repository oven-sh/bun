import { rand, pick, vocabulary, start, done } from "../harness.mjs";
const words = vocabulary(2000);
const record = id => ({
  id,
  name: pick(words) + " " + pick(words),
  age: rand(90),
  score: rand(10000) / 100,
  tags: [pick(words), pick(words)],
  address: { city: words[rand(50)], zip: rand(99999) },
  active: rand(2) === 0,
});
const text = JSON.stringify(
  Array.from({ length: 5000 }, (_, i) => record(i)),
  null,
  1,
);
function parse(s) {
  let i = 0;
  const skip = () => {
    while (s[i] === " " || s[i] === "\n") i++;
  };
  function string() {
    let out = "";
    for (i++; s[i] !== '"'; i++) out += s[i] === "\\" ? s[++i] : s[i];
    i++;
    return out;
  }
  function value() {
    skip();
    const c = s[i];
    if (c === "{") {
      const o = {};
      do {
        i++;
        skip();
        const k = string();
        i++;
        o[k] = value();
        skip();
      } while (s[i] === ",");
      i++;
      return o;
    }
    if (c === "[") {
      const a = [];
      do {
        i++;
        a.push(value());
        skip();
      } while (s[i] === ",");
      i++;
      return a;
    }
    if (c === '"') return string();
    if (s.startsWith("true", i)) {
      i += 4;
      return true;
    }
    if (s.startsWith("false", i)) {
      i += 5;
      return false;
    }
    const from = i;
    while ((s[i] >= "0" && s[i] <= "9") || s[i] === ".") i++;
    return Number(s.slice(from, i));
  }
  return value();
}
const print = v =>
  Array.isArray(v)
    ? `[${v.map(print).join(",")}]`
    : typeof v === "object"
      ? `{${Object.keys(v)
          .map(k => `"${k}":${print(v[k])}`)
          .join(",")}}`
      : typeof v === "string"
        ? `"${v}"`
        : String(v);
start();
let sum = 0;
for (let r = 0; r < 40; r++) sum += print(parse(text)).length;
done(sum);
