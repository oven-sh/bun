// It needs no engine.
for (const source of [
  { type: "Buffer", data: [1, 2] },
  { length: 2, 0: 1, 1: "258" },
  { valueOf: () => "text" },
  new Set([3, 4]),
  Object("text"),
  Object(2),
  [5, 6],
])
  console.log(new Buffer(source).toString("hex"), Buffer.isBuffer(Buffer(source)));
