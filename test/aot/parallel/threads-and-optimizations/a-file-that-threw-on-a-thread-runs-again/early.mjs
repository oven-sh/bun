import "./starter.mjs";
import "./user.mjs";

export function tryToLoad() {
  try {
    return import.meta.require("./fails-once.cjs").run;
  } catch (error) {
    return error.message;
  }
}
