// The compiler sees import.meta.require("<constant>") as it is written. As a call of `require`, it would be a call of the `require` that View.tsx declares.
import { View } from "./View";

console.log(View({ prefix: "p:" }));
