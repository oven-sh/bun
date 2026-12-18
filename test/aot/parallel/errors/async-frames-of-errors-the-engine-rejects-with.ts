// An error that the engine rejects a promise with by itself lists the async functions that wait for it, innermost first.
async function inner(bytes: Uint8Array) {
  return await WebAssembly.compile(bytes);
}
async function middle(bytes: Uint8Array) {
  return (await inner(bytes)) instanceof WebAssembly.Module;
}
async function outer(bytes: Uint8Array) {
  return (await middle(bytes)) ? 1 : 0;
}
try {
  // The version of these bytes is 9.9.9.9.
  await outer(new Uint8Array([0, 97, 115, 109, 9, 9, 9, 9]));
} catch (error) {
  const frames = String((error as Error).stack)
    .split("\n")
    .filter(line => line.includes("at async "));
  const names = frames.map(line => line.trim().split(" ")[2]).join(" ");
  const lines = frames.map(line => Number(line.split(":").at(-2)));
  const ascending = lines[0] < lines[1] && lines[1] < lines[2];
  console.log((error as Error).name, names, ascending);
  // Two runs that list nothing agree with each other.
  if (names !== "inner middle outer" || !ascending) process.exitCode = 1;
}
