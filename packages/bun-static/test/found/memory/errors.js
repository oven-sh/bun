// default, open, dynamic
import { check, zero } from "./common.js";

// Making the error takes more of the stack than is left.
const values = [null, { left: 1 }, () => {}, 5];
const attempts = [x => x.left, x => x(), x => (x.left = 2), ({ left }) => left, x => [...x], x => "left" in x];
let [tries, caught] = [0, 0];
function sink() {
  try {
    sink();
  } catch (error) {
    for (const attempt of attempts)
      for (let n = zero; n < values.length; n++)
        try {
          attempt(values[n]);
        } catch (e) {
          caught += e instanceof TypeError;
        }
    if (tries++ < 200) throw error;
  }
}
sink();
check("type errors at the brink", caught > 0);
console.log("done");
