import { ring } from "./ring-a.mjs";
export let seen;
try {
  seen = ring;
} catch (error) {
  seen = error.name;
}
