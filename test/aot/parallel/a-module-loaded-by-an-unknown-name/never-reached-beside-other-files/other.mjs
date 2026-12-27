export async function wait() {
  for await (const value of [Promise.resolve(1)]) console.log(value);
}
export function sorted(values) {
  return Array.from(new Set(values)).sort((a, b) => a - b);
}
await wait();
