// With emitDecoratorMetadata a module does not run if its names are only in types that no metadata names.
import { Named } from "./named";
import { Shape } from "./types";
import { Unnamed } from "./unnamed";

const note = (..._parts: unknown[]): void => {};
@note
class Holder {
  @note named!: Named;
  @note list!: Unnamed[];
  @note either!: Shape | string;
  @note declare declared: Unnamed;
  constructor(shape: Shape);
  constructor(_shape: unknown) {}
}
console.log(Holder.name);
