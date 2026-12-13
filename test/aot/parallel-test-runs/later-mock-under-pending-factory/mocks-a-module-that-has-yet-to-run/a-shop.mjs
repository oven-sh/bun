import { sign } from "./a-sign.mjs";
import { total } from "./a-order.mjs";
console.log("run shop");
export const open = () => `${sign()}: ${total()}`;
