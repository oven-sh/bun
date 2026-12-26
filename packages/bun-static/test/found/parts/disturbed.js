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

check("a missing parameter inherits nothing from Object.prototype", log => {
  function listed(a, b) {
    return [b, Array.from(arguments)];
  }
  function revealed(a, b = "default", ...rest) {
    return [b, rest, opaque(arguments).length];
  }
  function* long(a, b, c, d, e, f) {
    yield [b, e, f, Array.from(arguments)];
  }
  if (!isTraining) Object.prototype[1] = Object.prototype[5] = "inherited";
  const found = [listed(0), revealed(0), revealed(0, 1, 2), ...long(0), ...long(0, 1, 2, 3, 4)];
  if (!isTraining) (delete Object.prototype[1], delete Object.prototype[5]);
  log(found);
});
