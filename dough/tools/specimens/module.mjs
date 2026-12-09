/**
 * Builds the packing list for an order of seeds.
 * @module packing
 */
import path from "node:path";
import "./script.js";
import Quantity, { convert, GRAM, KILOGRAM as KG } from "./units.mjs";
import table, * as format from "./format.mjs";
import * as units from "./units.mjs";
import { default as library, renderToString } from "./vdom.mjs";
import {
  capitalize,
  formatPrice,
  formatWeight as weightLabel, // the longer name reads badly in templates
  plural,
} from "./format.mjs";
import {} from "./units.mjs";

export * from "./units.mjs";
export * as text from "./format.mjs";
export { default as Quantity, OUNCE as OZ } from "./units.mjs";
export { months, season as sowingSeason } from "./format.mjs";
export { default as vdom } from "./vdom.mjs";

export const BOX_WEIGHT = 120 * GRAM;
export const here = path.basename(new URL(import.meta.url).pathname);
export let packed = 0,
  refused = 0;
export var carrier;

const catalogue = {
  bean: { grams: 40, cents: 280, sow: [5, 7] },
  beet: { grams: 8, cents: 195, sow: [4, 7] },
  squash: { grams: 15, cents: 320, sow: [5, 6] },
  clover: { grams: 900, cents: 1450, sow: [3, 9] },
};

export const { bean, beet: beetroot, ...otherSeeds } = catalogue;
export const [smallest, , largest = smallest] = [8, 15, 900];

export function lineFor(name, count) {
  const seed = catalogue[name];
  if (!seed) {
    refused++;
    return null;
  }
  packed += count;
  return { name, count, grams: seed.grams * count, cents: seed.cents * count };
}

export function* boxes(lines, limit = 2 * KG) {
  let box = [];
  let grams = BOX_WEIGHT;
  for (const line of lines) {
    if (box.length > 0 && grams + line.grams > limit) {
      yield { lines: box, grams };
      box = [];
      grams = BOX_WEIGHT;
    }
    box.push(line);
    grams += line.grams;
  }
  if (box.length > 0) yield { lines: box, grams };
}

export async function loadHelper(name) {
  const helper = await import(`./${name}.mjs`);
  return Object.keys(helper).sort();
}

export async function* labels(parcels) {
  const { season } = await import("./format.mjs");
  for (const { lines } of parcels) {
    yield lines.map((line) => `${line.name} (${season(...catalogue[line.name].sow)})`).join(", ");
  }
}

export class Order {
  lines = [];

  add(name, count = 1) {
    const line = lineFor(name, count);
    if (line) this.lines.push(line);
    return this;
  }

  get total() {
    return this.lines.reduce((cents, line) => cents + line.cents, 0);
  }
}

function summarize(order) {
  const rows = order.lines.map((line) => [capitalize(line.name), plural(line.count, "packet")]);
  rows.push(["Total", formatPrice(order.total)]);
  return table(rows);
}

const heading = (title) => renderToString(library.createElement("h1", { className: "title" }, title));

export { summarize, heading as renderHeading, catalogue };
export {};

export default async function run(print = console.log) {
  const order = new Order().add("bean", 3).add("clover", 2).add("rose").add("squash");
  const parcels = [...boxes(order.lines)];
  print(heading(`Packing list & ${here}`));
  print(summarize(order));
  for await (const label of labels(parcels)) {
    print(label);
  }
  print(parcels.map((parcel) => weightLabel(parcel.grams)).join(" + "));
  print(`${new Quantity(2, "lb").plus(new Quantity(250)).to("kg")}`, convert(1, "oz", "g"), units.conversions);
}

// Top-level await: the module is ready once the lookups below are done.
const [helperNames, { default: Fallback }] = await Promise.all([loadHelper("units"), import("./units.mjs")]);
carrier = Fallback === Quantity ? "post" : "courier";

if (import.meta.url.endsWith(here) && helperNames.includes("convert")) {
  await run();
  console.log(format.plural(packed, "packet"), refused, carrier, typeof import.meta);
}
