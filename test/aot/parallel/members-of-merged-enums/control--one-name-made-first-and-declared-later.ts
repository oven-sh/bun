enum Level {
  // @ts-expect-error
  Low = 1,
}
declare enum Level {
  // @ts-expect-error
  Low = 5,
}
console.log(Level.Low, Level.Low === 1 ? "made" : "declared");
