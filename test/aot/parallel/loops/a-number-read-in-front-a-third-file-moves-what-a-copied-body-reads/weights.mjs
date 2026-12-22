export const weights = JSON.parse("[0.5,1.5,2.5,3.5]");
export function move(v) {
  weights[0] = v;
}
