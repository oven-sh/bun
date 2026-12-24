// Under verbatimModuleSyntax the module of a type that emitDecoratorMetadata reads runs, also if no metadata names it.
import { Unnamed } from "./unnamed";

const note = (..._parts: unknown[]): void => {};
class Holder {
  @note list!: Unnamed[];
}
console.log(Holder.name);
