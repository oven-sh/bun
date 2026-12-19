export let count = 0;
export let latest = { count };
export const name = "exports";
export function step() {
  latest = { count: ++count };
}
