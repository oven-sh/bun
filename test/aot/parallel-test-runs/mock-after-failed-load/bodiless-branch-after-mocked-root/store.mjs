import { region } from "./settings.mjs";
export function list() {
  return "list " + region();
}
