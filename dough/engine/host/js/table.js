"use strict";
// `console.table`
const width = binding.stringWidth;

function draw(rows, centers) {
  const widths = rows[0].map((_, i) => Math.max(...rows.map(row => width(row[i]))) + 2);
  const rule = (left, middle, right) => left + widths.map(w => "─".repeat(w)).join(middle) + right + "\n";
  const cell = (text, i) => {
    const room = widths[i] - width(text);
    const before = centers ? room >> 1 : 1;
    return " ".repeat(before) + text + " ".repeat(room - before);
  };
  const [head, ...rest] = rows.map(row => "│" + row.map(cell).join("│") + "│\n");
  return rule("┌", "┬", "┐") + head + rule("├", "┼", "┤") + rest.join("") + rule("└", "┴", "┘");
}

/** `style` has `show`, the names of the first column, and whether cells are centered. */
module.exports = function table(data, properties, style = { show: v => (typeof v === "string" ? v : binding.inspectOnOneLine(v)), index: "", iteration: "" }) {
  if (properties !== undefined && !Array.isArray(properties)) throw require("internal/errors").ERR_INVALID_ARG_TYPE("properties", "an instance of Array", properties);
  const { show, centers } = style;
  if (data instanceof Map) return draw([[style.iteration, "Key", "Values"], ...[...data].map(([k, v], i) => [`${i}`, show(k), show(v)])], centers);
  const isIterated = !Array.isArray(data) && typeof data[Symbol.iterator] === "function";
  const entries = Object.entries(isIterated ? [...data] : data);
  const isRecord = v => Object(v) === v && typeof v !== "function";
  const columns = properties?.map(String) ?? [...new Set(entries.flatMap(([, v]) => (isRecord(v) ? Object.keys(v) : [])))];
  const hasValues = entries.some(([, v]) => !isRecord(v));
  const row = ([key, v]) => [key, ...columns.map(c => (isRecord(v) && Object.hasOwn(v, c) ? show(v[c]) : "")), ...(hasValues ? [isRecord(v) ? "" : show(v)] : [])];
  return draw([[isIterated ? style.iteration : style.index, ...columns, ...(hasValues ? ["Values"] : [])], ...entries.map(row)], centers);
};
