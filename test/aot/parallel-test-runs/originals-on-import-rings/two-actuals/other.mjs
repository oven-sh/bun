import { order } from "./log.mjs";
import * as ring from "./a.mjs";
import { low } from "./low.mjs";
order.push("other");
export const other = "real";
export const sees = () => {
  try {
    return String(ring.name);
  } catch (e) {
    return e.constructor.name;
  }
};
