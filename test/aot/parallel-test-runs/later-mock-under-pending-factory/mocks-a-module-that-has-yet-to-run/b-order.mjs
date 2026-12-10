import { tax } from "./b-tax.mjs";
import { price } from "./b-price.mjs";
console.log("run order");
export const total = () => `${price()} and ${tax()}`;
