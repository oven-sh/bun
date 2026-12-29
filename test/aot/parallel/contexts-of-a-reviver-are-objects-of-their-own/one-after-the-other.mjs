// JSON.parse hands its reviver a new object for each value: { source } for a number, a string, a boolean and null.
// The programs beside this one change the first contexts of a process, which are made in another way.
const text = JSON.stringify(Array.from({ length: 12 }, (_, i) => i + 0.5));

function contextsOf(text) {
  const contexts = [];
  JSON.parse(text, (key, value, context) => {
    if (key !== "") contexts.push(context);
    return value;
  });
  return contexts;
}

const show = contexts => contexts.map(it => JSON.stringify(it)).join(" ");

function report(title, change) {
  const contexts = contextsOf(text);
  change(contexts);
  console.log(title, show(contexts));
  console.log(contexts.map(it => `${it.source} ${it.extra} ${"extra" in it} ${Object.keys(it).length}`).join(", "));
}

report("read", () => {});
report("one more property", contexts => void (contexts[0].extra = "one"));
report("an object for it", contexts => void (contexts[3].extra = { inner: 1 }));
report("many more", contexts => {
  for (let i = 0; i < 100; i++) contexts[2]["p" + i] = i;
});
report("deleted", contexts => void delete contexts[4].source);
report("deleted, and another one", contexts => {
  delete contexts[4].source;
  contexts[4].extra = "instead";
});
report("another value", contexts => void (contexts[5].source = "mine"));
report("not enumerable", contexts => void Object.defineProperty(contexts[6], "source", { enumerable: false }));
report("frozen", contexts => {
  Object.freeze(contexts[7]);
  contexts[8].extra = "added";
  console.log(contexts.map(it => Object.isFrozen(it)).join(" "));
});

function inside(title, change) {
  const seen = [];
  JSON.parse(`{ "a": 1, "b": { "c": "two", "d": [3, null, true] }, "e": 4 }`, (key, value, context) => {
    change(key, context);
    seen.push(`${key}: ${context.source} ${context.extra} ${JSON.stringify(context)}`);
    return value;
  });
  console.log(title, seen.join(", "));
}

inside("the first alone", (key, context) => {
  if (key === "a") context.extra = key;
});
inside("a later one", (key, context) => {
  if (key === "1") context.extra = key;
});
inside("a name for each", (key, context) => void (context["name " + key] = key));
inside("the same name", (key, context) => void (context.extra = key));
inside("deleted on the way", (key, context) => {
  if (key === "c") delete context.source;
});
