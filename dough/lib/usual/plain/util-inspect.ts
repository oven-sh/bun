"use dough";
// For programs that look at the defaults, or change them
import { formatWithOptions as typedFormat, inspect as typedInspect } from "typed:util";

const defaults = Object.seal({
  showHidden: false, depth: 2, colors: false, customInspect: true, showProxy: false, maxArrayLength: 100, maxStringLength: 10000, breakLength: 80, compact: 3, sorted: false, getters: false,
  numericSeparator: false,
});
const first = { ...defaults }, changed = () => Object.fromEntries(Object.entries(defaults).filter(([name, value]) => value !== first[name]));
const from = (start, end, names) => names.split(" ").map((name, i) => [name, [start + i, end]]), hues = "Black Red Green Yellow Blue Magenta Cyan White";

export function inspect(x, options, depth, colors) {
  const given = typeof options === "boolean" ? { showHidden: options } : options;
  return typedInspect(x, { ...changed(), ...(depth !== undefined && { depth }), ...(colors !== undefined && { colors }), ...given });
}

export function format(...args) {
  return typedFormat(changed(), ...args);
}

export function formatWithOptions(options, ...args) {
  return typedFormat({ ...changed(), ...options }, ...args);
}

inspect.custom = Symbol.for("nodejs.util.inspect.custom");
Object.defineProperty(inspect, "defaultOptions", { get: () => defaults, set: options => void Object.assign(defaults, options) });
const colors = { __proto__: null, reset: [0, 0], bold: [1, 22], dim: [2, 22], italic: [3, 23], underline: [4, 24], blink: [5, 25], inverse: [7, 27], hidden: [8, 28], strikethrough: [9, 29] };
Object.assign(colors, { doubleunderline: [21, 24] }, Object.fromEntries([...from(30, 39, hues.toLowerCase()), ...from(40, 49, hues.replace(/\b(?=\w)/g, "bg"))]));
Object.assign(colors, { framed: [51, 54], overlined: [53, 55], gray: [90, 39] }, Object.fromEntries(from(91, 39, hues.slice(6).toLowerCase().replace(/\b(?!\w)/g, "Bright"))));
Object.assign(colors, { bgGray: [100, 49] }, Object.fromEntries(from(101, 49, hues.slice(6).replace(/\w+/g, "bg$&Bright"))));
for (const pair of "gray grey;gray blackBright;bgGray bgGrey;bgGray bgBlackBright;dim faint;strikethrough crossedout;strikethrough strikeThrough;strikethrough crossedOut;hidden conceal;inverse swapColors;inverse swapcolors;doubleunderline doubleUnderline".split(";")) {
  Object.defineProperty(colors, pair.split(" ")[1], { get: () => colors[pair.split(" ")[0]] });
}
const styles = { __proto__: null, special: "cyan", number: "yellow", bigint: "yellow", boolean: "yellow", undefined: "grey", null: "bold", string: "green", symbol: "green", date: "magenta" };
Object.assign(styles, { regexp: function highlightRegExp() { $$lacking(); }, module: "underline" });
/** It traps when they are changed. */
const fixed = all => new Proxy(all, { set: () => $$lacking(), defineProperty: () => $$lacking(), deleteProperty: () => $$lacking() });
for (const [name, value] of Object.entries({ colors: fixed(colors), styles: fixed(styles) })) Object.defineProperty(inspect, name, { get: () => value, set: () => $$lacking(), enumerable: true });
