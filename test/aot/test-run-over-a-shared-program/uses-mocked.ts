import { real, value } from "./mocked";
export function viaImport() {
  return real() + ":" + value;
}
