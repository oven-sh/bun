import { price } from "./price.ts";
globalThis.orders = (globalThis.orders || 0) + 1;
console.log("the body of the order", globalThis.orders);
const run = globalThis.orders;
export const order = () => "order " + run + " at " + price();
