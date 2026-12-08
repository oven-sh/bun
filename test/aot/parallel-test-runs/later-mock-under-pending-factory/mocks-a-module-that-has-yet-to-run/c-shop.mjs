import { sign } from "./c-sign.mjs";
import { total } from "./c-order.mjs";
console.log("run shop");
export const open = () => `${sign()}: ${total()}`;
