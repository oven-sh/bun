import { order } from "./log.js";
const ring = { name: "none" };
order.push("other");
export const other = "real";
export const seesRing = () => {
  try {
    return ring.name;
  } catch (e) {
    return e.constructor.name;
  }
};
