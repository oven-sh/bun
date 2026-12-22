export function peek() {
  return String(E.A);
}
const E = {};
export const early = peek();
E.A = 0;
