// The build resolves these members by itself, and the object that has them may never be made.
import * as imported from "./imported";
import * as passedOn from "./passed-on";
import type { Mark, Pos } from "./imported";

type Exports = typeof import("./imported");
namespace Space { export const origin = imported.origin, pair = imported.pair, span = imported.span, mark = imported.mark; }
class Statics { static origin = imported.origin; static pair = imported.pair; static span = imported.span; static mark = imported.mark; }
const constant: Exports = { origin: { line: 1, column: 2 }, pair: [3, 4], span: { start: { line: 5, column: 6 } }, mark: { at: { line: 7, column: 8 } } };
const onlyRead: { origin: Pos } = { origin: { line: 2, column: 3 } };

async function ofImport() {
  const { line, column } = imported.origin, { span: { start: { line: first } } } = imported, [left] = imported.pair;
  const copy: Mark = { at: { ...imported.origin } };
  console.log(line, column, first, left, copy.at.line, imported.origin.line, imported.origin.line * imported.origin.column, imported.pair.length, typeof imported.span.start, imported?.span.start.column, imported.mark.at.line);
}
async function ofExport() {
  const { line, column } = passedOn.inner.origin, { span: { start: { line: first } } } = passedOn.inner, [left] = passedOn.inner.pair;
  const copy: Mark = { at: { ...passedOn.inner.origin } };
  console.log(line, column, first, left, copy.at.line, passedOn.inner.origin.line, passedOn.inner.origin.line * passedOn.inner.origin.column, passedOn.inner.pair.length, typeof passedOn.inner.span.start, passedOn.inner?.span.start.column, passedOn.inner.mark.at.line);
}
async function ofLoaded() {
  const m = await import("./imported");
  const { line, column } = m.origin, { span: { start: { line: first } } } = m, [left] = m.pair;
  const copy: Mark = { at: { ...m.origin } };
  console.log(line, column, first, left, copy.at.line, m.origin.line, m.origin.line * m.origin.column, m.pair.length, typeof m.span.start, m?.span.start.column, m.mark.at.line);
}
async function ofRequired() {
  const m: Exports = require("./imported");
  const { line, column } = m.origin, { span: { start: { line: first } } } = m, [left] = m.pair;
  const copy: Mark = { at: { ...m.origin } };
  console.log(line, column, first, left, copy.at.line, m.origin.line, m.origin.line * m.origin.column, m.pair.length, typeof m.span.start, m?.span.start.column, m.mark.at.line);
}
async function ofCommonJS() {
  const m: Exports = require("./common.cts");
  const { line, column } = m.origin, { span: { start: { line: first } } } = m, [left] = m.pair;
  const copy: Mark = { at: { ...m.origin } };
  console.log(line, column, first, left, copy.at.line, m.origin.line, m.origin.line * m.origin.column, m.pair.length, typeof m.span.start, m?.span.start.column, m.mark.at.line);
}
async function ofNamespace() {
  const { line, column } = Space.origin, { span: { start: { line: first } } } = Space, [left] = Space.pair;
  const copy: Mark = { at: { ...Space.origin } };
  console.log(line, column, first, left, copy.at.line, Space.origin.line, Space.origin.line * Space.origin.column, Space.pair.length, typeof Space.span.start, Space?.span.start.column, Space.mark.at.line);
}
async function ofClass() {
  const { line, column } = Statics.origin, { span: { start: { line: first } } } = Statics, [left] = Statics.pair;
  const copy: Mark = { at: { ...Statics.origin } };
  console.log(line, column, first, left, copy.at.line, Statics.origin.line, Statics.origin.line * Statics.origin.column, Statics.pair.length, typeof Statics.span.start, Statics?.span.start.column, Statics.mark.at.line);
}
async function ofConstant() {
  const { line, column } = constant.origin, { span: { start: { line: first } } } = constant, [left] = constant.pair;
  const copy: Mark = { at: { ...constant.origin } };
  console.log(line, column, first, left, copy.at.line, constant.origin.line, constant.origin.line * constant.origin.column, constant.pair.length, typeof constant.span.start, constant?.span.start.column, constant.mark.at.line);
}
for (const read of [ofImport, ofExport, ofLoaded, ofRequired, ofCommonJS, ofNamespace, ofClass, ofConstant]) await read();
console.log(onlyRead.origin.line * onlyRead.origin.column);
