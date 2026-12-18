// These change built-ins for good.
import { check, isTraining, opaque } from "./check.js";

check("arguments inherits nothing from Array.prototype", log => {
  function listed(a, b) {
    return [b, (() => arguments[opaque(1)])()];
  }
  function unlisted() {
    return arguments[opaque(1)];
  }
  if (!isTraining) Array.prototype[1] = "inherited";
  const found = [listed(0), unlisted(0)];
  if (!isTraining) delete Array.prototype[1];
  log(found);
});
