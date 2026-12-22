import * as ring from "./a.js";
export const part = "real";
export const seesRing = () => {
  try {
    return ring.name;
  } catch (e) {
    return e.constructor.name;
  }
};
