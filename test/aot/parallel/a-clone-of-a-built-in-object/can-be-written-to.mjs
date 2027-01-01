// The properties of the original are read-only in an executable. Those of the copy are not.
for (const original of [process.versions, process.release]) {
  const copy = structuredClone(original);
  const [key] = Object.keys(copy);
  copy[key] = "written";
  console.log(copy[key], delete copy[key]);
}
console.log(process.versions.bun === Bun.version, process.release.name);
