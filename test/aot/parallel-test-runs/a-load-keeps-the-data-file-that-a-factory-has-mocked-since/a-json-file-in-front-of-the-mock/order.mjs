import values from "./tax.json";
import { price } from "./price.mjs";
export const total = price + " " + values.tax;
console.log("order", total);
