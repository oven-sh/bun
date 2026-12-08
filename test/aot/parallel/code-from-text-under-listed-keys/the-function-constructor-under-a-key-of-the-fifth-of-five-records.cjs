function globalObject() {
  return this;
}

const found = [];

function look(holder, names) {
  for (const name of Object.keys(names)) if (typeof holder[name] === "function") found.push(holder[name]("return 2")());
}

const holder = globalObject.call(null);
look(holder, { first: 1 });
look(holder, { second: 1 });
look(holder, { third: 1 });
look(holder, { fourth: 1 });
look(holder, { Function: 1 });
console.log(found.join());
