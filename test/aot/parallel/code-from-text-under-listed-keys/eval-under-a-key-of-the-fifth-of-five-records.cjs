function globalObject() {
  return this;
}

const found = [];

function look(holder, names) {
  for (const name in names) if (typeof holder[name] === "function") found.push(holder[name]("1 + 1"));
}

const holder = globalObject.call(null);
look(holder, { first: 1 });
look(holder, { second: 1 });
look(holder, { third: 1 });
look(holder, { fourth: 1 });
look(holder, { eval: 1 });
console.log(found.join());
