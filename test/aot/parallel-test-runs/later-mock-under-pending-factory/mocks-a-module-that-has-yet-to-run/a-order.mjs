import { tax } from "./a-tax.mjs";
import { price } from "./a-price.mjs";
console.log("run order");
export const total = () => `${price()} and ${tax()}`;
