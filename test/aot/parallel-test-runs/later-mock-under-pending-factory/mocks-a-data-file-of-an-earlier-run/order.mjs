import values from "./tax.json";
import { price } from "./price.mjs";
console.log("run order");
export const total = () => `${price()} and ${values.tax}`;
