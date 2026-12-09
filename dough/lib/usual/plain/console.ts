"use dough";
import { formatWithOptions, inspect } from "node:util";

const widthOf = text => $$widthOf(text), isPlain = v => v === null || (typeof v !== "object" && typeof v !== "function");

function drawn(head, columns) {
  const rows = Math.max(...columns.map(it => it.length)), widths = head.map((name, i) => Math.max(widthOf(name), ...columns[i].map(it => widthOf(it ?? ""))) + 2);
  const line = (left, middle, right) => left + widths.map(it => "\u2500".repeat(it)).join(middle) + right;
  const row = cells => "\u2502" + cells.map((it, i) => " ".repeat((widths[i] - widthOf(it)) >> 1) + it + " ".repeat((widths[i] - widthOf(it) + 1) >> 1)).join("\u2502") + "\u2502\n";
  let all = line("\u250c", "\u252c", "\u2510\n") + row(head) + line("\u251c", "\u253c", "\u2524\n");
  for (let i = 0; i < rows; i++) all += row(columns.map(it => it[i] ?? ""));
  return all + line("\u2514", "\u2534", "\u2518");
}

function tableOf(data, names, shown) {
  const counted = all => all.map((it, i) => `${i}`);
  if (data instanceof Map) return drawn(["(iteration index)", "Key", "Values"], [counted([...data]), [...data.keys()].map(shown), [...data.values()].map(shown)]);
  if (data instanceof Set) return drawn(["(iteration index)", "Values"], [counted([...data]), [...data].map(shown)]);
  const keys = Object.keys(data), columns = { __proto__: null }, values = [];
  keys.forEach((key, i) => {
    const item = data[key];
    if (isPlain(item)) return void (values[i] = shown(item));
    for (const name of names ?? Object.keys(item)) (columns[name] ??= [])[i] = Object.hasOwn(item, name) ? shown(item[name]) : "";
  });
  const dense = all => keys.map((key, i) => all[i]), hasValues = values.length > 0;
  return drawn(["(index)", ...Object.keys(columns), ...(hasValues ? ["Values"] : [])], [keys, ...Object.values(columns).map(dense), ...(hasValues ? [dense(values)] : [])]);
}

function lasted(ms) {
  if (ms < 1000) return `${Number(ms.toFixed(3))}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(3)}s`;
  const two = n => `${n}`.padStart(2, "0"), minutes = Math.floor(ms / 60000), rest = ((ms % 60000) / 1000).toFixed(3).padStart(6, "0");
  return minutes < 60 ? `${minutes}:${rest} (m:ss.mmm)` : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${rest} (h:mm:ss.mmm)`;
}

export class Console {
  constructor(options, errors) {
    const { stdout, stderr = stdout, inspectOptions = {}, groupIndentation = 2, colorMode = "auto" } = !options || typeof options.write === "function" ? { stdout: options, stderr: errors } : options;
    for (const [name, it] of [["stdout", stdout], ["stderr", stderr]]) if (typeof it?.write !== "function") throw $$coded("TypeError", "ERR_CONSOLE_WRITABLE_STREAM", name + " is not a writable stream");
    const counts = new Map(), times = new Map(), how = to => ({ colors: colorMode === "auto" ? !!to.isTTY && (to.getColorDepth?.() ?? 4) > 2 : colorMode, ...inspectOptions });
    let indent = "";
    const put = (to, text) => void to.write(indent + text.replaceAll("\n", "\n" + indent) + "\n");
    const log = (...args) => put(stdout, formatWithOptions(how(stdout), ...args)), warn = (...args) => put(stderr, formatWithOptions(how(stderr), ...args));
    const group = (...args) => {
      if (args.length > 0) log(...args);
      indent += " ".repeat(groupIndentation);
    };
    const tell = (name, label, more) => (times.has(label) ? (log("%s: %s", label, lasted(performance.now() - times.get(label)), ...more), true) : process.emitWarning(`No such label '${label}' for console.${name}()`));
    const shown = v => inspect(v, { depth: !isPlain(v) && !Array.isArray(v) && Object.keys(v).length > 2 ? -1 : 0, maxArrayLength: 3, breakLength: Infinity, ...how(stdout) });
    Object.assign(this, { log, warn, info: log, debug: log, dirxml: log, error: warn, group, groupCollapsed: group });
    Object.assign(this, {
      dir: (x, options) => put(stdout, inspect(x, { customInspect: false, ...how(stdout), ...options })),
      time: (label = "default") => void (times.has(`${label}`) ? process.emitWarning(`Label '${label}' already exists for console.time()`) : times.set(`${label}`, performance.now())),
      timeEnd: (label = "default") => void (tell("timeEnd", `${label}`, []) && times.delete(`${label}`)),
      timeLog: (label = "default", ...more) => void tell("timeLog", `${label}`, more),
      trace: (...args) => warn("Trace" + (args.length > 0 ? ": " + formatWithOptions(how(stderr), ...args) : "")),
      assert: (holds, first, ...rest) => void (holds || warn("Assertion failed" + (first === undefined ? "" : `: ${first}`), ...rest)),
      clear: () => void (stdout.isTTY && process.env.TERM !== "dumb" && (stdout.write("\x1b[1;1H"), stdout.write("\x1b[0J"))),
      count(label = "default") {
        counts.set(`${label}`, (counts.get(`${label}`) ?? 0) + 1);
        log(`${label}: ${counts.get(`${label}`)}`);
      },
      countReset: (label = "default") => void (counts.delete(`${label}`) || process.emitWarning(`Count for '${label}' does not exist`)),
      groupEnd: () => void (indent = indent.slice(0, indent.length - groupIndentation)),
      table(data, names) {
        if (names !== undefined && !Array.isArray(names)) $$mustBe("properties", "an instance of Array", names);
        log(data === null || typeof data !== "object" ? data : tableOf(data, names, shown));
      },
    });
  }
}

$$old(Console, true);
