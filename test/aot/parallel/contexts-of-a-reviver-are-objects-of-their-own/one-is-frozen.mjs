const contexts = [];
JSON.parse("[0.5, 1.5, 2.5, 3.5, 4.5]", (key, value, context) => {
  if (key !== "") contexts.push(context);
  return value;
});
Object.freeze(contexts[3]);
contexts[4].extra = "added";
console.log(contexts.map(it => Object.isFrozen(it)).join(" "));
for (const it of contexts) console.log(it.source, it.extra, "extra" in it, Object.keys(it).length, JSON.stringify(it));
