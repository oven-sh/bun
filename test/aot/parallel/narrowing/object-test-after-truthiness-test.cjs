let calls = 0;
function call(value) {
  calls++;
  return value;
}
const questions = {
  inIf(value) {
    if (value && typeof value === "object") return "object";
    return "other";
  },
  negated(value) {
    if (!value || typeof value !== "object") return "other";
    return "object";
  },
  asBoolean(value) {
    return !!value && typeof value === "object";
  },
  asNegatedBoolean(value) {
    return !value || typeof value !== "object";
  },
  asValue(value) {
    return value && typeof value == "object";
  },
  orValue(value) {
    return !value || typeof value != "object" || value;
  },
  keptTruth(value) {
    const is = !!value && typeof value === "object" && value.a === 1;
    return is ? value.a : is;
  },
  withCall(value) {
    const before = calls;
    const is = value && call(value) && typeof value === "object";
    return [!!is, calls - before];
  },
  withCallBehind(value) {
    const before = calls;
    if (value && typeof value === "object" && call(value)) return calls - before;
    return -(calls - before);
  },
  withStore(value) {
    if (value && ((value = null), true) && typeof value === "object") return "null";
    return "other" + value;
  },
  two(value) {
    const all = [];
    for (const other of samples)
      all.push(value && other && typeof value == "object" && typeof other == "object" ? 1 : 0);
    return all;
  },
  ofAnother(value, other = {}) {
    return value && typeof other === "object" ? "yes" : "no";
  },
  ofFunction(value) {
    if (value && (typeof value === "object" || typeof value === "function")) return "object or function";
    return "other";
  },
  inTernary(value) {
    return !!value && typeof value === "object" ? Object.keys(value).length : -1;
  },
  inLoop(value) {
    let n = 0;
    for (let i = 0; value && typeof value === "object" && i < 3; i++) {
      n++;
      if (i === 1) value = "text";
    }
    return n;
  },
  throughArguments(value) {
    if (value && (arguments[0] = 1) && typeof value === "object") return "object";
    return "other" + value;
  },
  behindNullish(value) {
    return (value ?? false) && typeof value === "object" ? "object" : "other";
  },
};
const samples = [
  undefined,
  null,
  false,
  true,
  0,
  1,
  NaN,
  2.5,
  "",
  "text",
  0n,
  1n,
  Symbol.iterator,
  {},
  { a: 1 },
  [],
  [1],
  () => 1,
  class {},
  new Proxy({}, {}),
  new Proxy(() => 1, {}),
  new String(""),
  new Boolean(false),
  /x/,
  new Date(0),
];
const show = value =>
  typeof value === "object" && value
    ? Object.prototype.toString.call(value) + JSON.stringify(value)
    : typeof value === "function"
      ? "function"
      : String(value);
for (let turn = 0; turn < 3; turn++)
  for (const name in questions) console.log(name, samples.map(value => show(questions[name](value))).join(" "));
