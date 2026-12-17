try {
  read();
} catch (error) {
  console.log(error.name);
}
throw new Error("hoisted");
const names = await import("./names.mjs");
function read() {
  return names.count;
}
