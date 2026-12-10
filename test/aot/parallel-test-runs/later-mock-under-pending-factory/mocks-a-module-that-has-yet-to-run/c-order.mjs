import { tax } from "./c-tax.mjs";
import { price } from "./c-price.mjs";
console.log("run order");
export const total = () => `${price()} and ${tax()}`;
