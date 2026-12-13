// A store into a field that a class without objects of its own has from definitions alone.
// Under: --aot-check=Validate: the check asked about the class that has no objects.
const list = [];
const out = [];

function see(object) {
  Object.defineProperty(object, "size", { get: () => "accessor", configurable: true });
  try {
    object.size = 7;
  } catch (error) {
    out.push(error.name);
  }
  out.push(object.size);
}

class Root {
  constructor() {
    list.push(this);
    if (list.length > 1) see(list[0]);
  }
}

class Make extends Root {
  size = "s";
}

for (let turn = 0; turn < 3; turn++) out.push(new Make().size);
console.log(out.join(" "), Object.hasOwn(list[0], "size"), list[0].size, list[2].size);
