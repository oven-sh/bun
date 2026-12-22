export let items = [];
export function add(x) {
  items.push(x);
  return items.length;
}
