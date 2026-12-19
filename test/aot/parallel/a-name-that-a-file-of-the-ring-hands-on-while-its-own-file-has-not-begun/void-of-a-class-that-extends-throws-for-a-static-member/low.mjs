import { late } from "./head.mjs";
class Local {}
void class extends Local {
  static x = late;
};
export const told = "loaded";
