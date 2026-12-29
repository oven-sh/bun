try {
  console.log("a-hook-that-requires:", globalThis.hook());
} catch (error) {
  console.log("a-hook-that-requires:", error.constructor.name);
}
export {};
