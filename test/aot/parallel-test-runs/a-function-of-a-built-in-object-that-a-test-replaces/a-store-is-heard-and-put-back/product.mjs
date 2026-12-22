export function write(value) {
  return JSON.stringify(value);
}
export function list(value) {
  return Array.isArray(value);
}
