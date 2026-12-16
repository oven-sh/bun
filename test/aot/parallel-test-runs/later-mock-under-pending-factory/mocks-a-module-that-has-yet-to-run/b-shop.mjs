import { sign } from "./b-sign.mjs";
import { total } from "./b-order.mjs";
console.log("run shop");
export const open = () => `${sign()}: ${total()}`;
