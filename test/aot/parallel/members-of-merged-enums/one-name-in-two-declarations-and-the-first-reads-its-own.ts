enum Level {
  // @ts-expect-error
  Low = 1,
  High = Low + 1,
}
enum Level {
  // @ts-expect-error
  Low = 5,
}
console.log(Level.Low, Level.High, Level.High === 2 ? "by the first" : "by the last");
