console.log("SAID tax runs");
export const rate = 2;
export let hits = 0;
export function fee() {
  return ++hits;
}
export default { rate };
