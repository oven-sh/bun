// The call has an argument that the program does not write: the function that the build made of the text.
import type { int32 } from "bun";

const one: int32 = 1;
console.log(new Function("k", "return k")(one), (0, eval)("k => k")(one));
