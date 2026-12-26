// Each is first tried where the stack ends, and has to work afterwards.
const nothing = process.argv[9];
const USES = [
  () => nothing.x,
  () => new Headers({ a: "1" }).get("a"),
  () => require("node:util").inspect(new Map()),
  () => new Bun.CookieMap("a=1").size,
];
for (const use of USES) {
  let left = 3000;
  const down = () => {
    try {
      down();
    } catch (error) {
      if (left-- <= 0) return;
      try {
        use();
      } catch {}
      throw error;
    }
    return 0;
  };
  down();
  try {
    console.log(use());
  } catch (error) {
    console.log(error.name);
  }
}
