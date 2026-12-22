declare enum Level {
  // @ts-expect-error
  Low = 1,
}
enum Level {
  // @ts-expect-error
  Low = 5,
} // @ts-expect-error
console.log(Level.Low, Level.Low === 5 ? "made" : "declared");
