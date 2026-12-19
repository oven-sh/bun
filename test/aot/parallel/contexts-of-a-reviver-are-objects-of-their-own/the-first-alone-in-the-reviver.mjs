JSON.parse(`{ "a": 1, "b": { "c": "two", "d": [3, null, true] }, "e": 4 }`, (key, value, context) => {
  if (key === "a") context.extra = key;
  console.log(key, context.source, context.extra, JSON.stringify(context));
  return value;
});
