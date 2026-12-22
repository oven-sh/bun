// Marks and measures. They stay here, on the static clock. Once the engine runs it gets copies, for its observers.

let entries = [];
const inEngine = (name, ...args) => $prelude.engine("read", $inEngine(`performance.${name}`), performance, ...args);
const isTime = x => typeof x === "number" && x >= 0 && x < Infinity;
const isOptions = x => x == null || x.constructor === Object;

const entryClass = Base => {
  class Entry {
    #facts;
    constructor(facts) {
      this.#facts = facts;
    }
    toJSON() {
      return { ...this.#facts };
    }
    static {
      for (const key of ["name", "entryType", "startTime", "duration", "detail"])
        Object.defineProperty(this.prototype, key, {
          get() {
            return this.#facts[key];
          },
          enumerable: true,
          configurable: true,
        });
    }
  }
  delete Object.setPrototypeOf(Entry.prototype, Base.prototype).constructor;
  return Entry;
};
const CLASSES = { mark: entryClass(PerformanceMark), measure: entryClass(PerformanceMeasure) };
function add(name, entryType, startTime, duration, detail = null) {
  const entry = new CLASSES[entryType]({ name, entryType, startTime, duration, detail: structuredClone(detail) });
  return adopt(entry);
}
/** Functions of observers.js. */
const observers = new Set();
/** The entry may be the engine's, which checks odd arguments. */
function adopt(entry) {
  for (const tell of observers) tell(entry);
  return (entries.push(entry), entry);
}

$provide("performance.mark", function mark(...args) {
  const [name, options] = args;
  const { startTime = performance.now(), detail } = isOptions(options) && (options ?? {});
  if (typeof name !== "string" || !isOptions(options) || !isTime(startTime)) return adopt(inEngine("mark", ...args));
  if ($prelude.engineLeads()) inEngine("mark", name, { startTime, detail });
  return add(name, "mark", startTime, 0, detail);
});
$provide("performance.measure", function measure(...args) {
  const [name, from, to] = args;
  const hasOptions = from != null && isOptions(from);
  const { start, end, duration, detail } = hasOptions ? from : { start: from, end: to };
  const timeOf = x =>
    typeof x === "string"
      ? entries.findLast(e => e.name === x && e.entryType === "mark")?.startTime
      : hasOptions && isTime(x)
        ? x
        : NaN;
  const given = [start, end, duration].filter(x => x !== undefined).length;
  const first = start !== undefined ? timeOf(start) : duration === undefined ? 0 : timeOf(end) - duration;
  const last = end !== undefined ? timeOf(end) : duration === undefined ? performance.now() : first + duration;
  if (
    typeof name !== "string" ||
    !isTime(first) ||
    !isTime(last) ||
    (hasOptions && (given % 3 === 0 || to !== undefined || !isTime(duration ?? 0)))
  )
    return adopt(inEngine("measure", ...args));
  if ($prelude.engineLeads()) inEngine("measure", name, { start: first, end: last, detail });
  return add(name, "measure", first, last - first, detail);
});

const clearer = (key, type) => name => {
  entries = entries.filter(e => e.entryType !== type || (name !== undefined && e.name !== `${name}`));
  if ($prelude.engineLeads()) inEngine(key, name);
};
$provide("performance.clearMarks", clearer("clearMarks", "mark"));
$provide("performance.clearMeasures", clearer("clearMeasures", "measure"));

const byTime = (a, b) => a.startTime - b.startTime || (b.entryType === "mark") - (a.entryType === "mark");
function find(key, args, name, type) {
  const found = entries.filter(
    e => (name === undefined || e.name === name) && (type === undefined || e.entryType === `${type}`),
  );
  if (($prelude.engineLeads() && !Object.hasOwn(CLASSES, type)) || (!args.length && key !== "getEntries"))
    for (const entry of inEngine(key, ...args)) if (!Object.hasOwn(CLASSES, entry.entryType)) found.push(entry);
  return found.sort(byTime);
}
// The engine's clock has started later.
$provide("performance.toJSON", function toJSON() {
  return Object.assign(inEngine("toJSON"), { timeOrigin: performance.timeOrigin });
});
$provide("performance.getEntries", () => find("getEntries", []));
$provide("performance.getEntriesByType", (...args) => find("getEntriesByType", args, undefined, `${args[0]}`));
$provide("performance.getEntriesByName", (...args) => find("getEntriesByName", args, `${args[0]}`, args[1]));

module.exports = { observers, ofType: type => entries.filter(e => e.entryType === type) };
