// One character beyond Latin-1 is the name of a property, the key that a build lists, and a text of the program: it is found by every way that asks for it, whoever made the text.
const object = { π: 1, 中: 2, a: 3, é: 4, ab: 5, "😀": 6 };
const chosen = ["π", "中"][process.argv.length > 99 ? 1 : 0];
const made = String.fromCharCode(960);
const cut = "aπb"[1];

const keys = Object.keys(object);
console.log(keys.join(), keys.map(key => object[key]).join(), keys.map(key => key.length).join());
for (const key in object) console.log(key, object[key], key === "π", key === chosen, key === made);
console.log(
  Object.entries(object)
    .map(([key, value]) => key + "=" + value)
    .join(),
);
console.log(Reflect.ownKeys(object).join(), Object.getOwnPropertyNames(object).join());
console.log(
  object.π,
  object["π"],
  object[chosen],
  object[made],
  object[cut],
  chosen in object,
  Object.hasOwn(object, made),
);

// The keys that were listed are keys again.
const copy = {};
for (const key of keys) copy[key] = object[key] * 10;
for (const key of Object.keys(copy)) copy[key]++;
console.log(JSON.stringify(copy), copy.π, copy[cut]);
delete copy[made];
console.log(Object.keys(copy).join(), "π" in copy, copy.中);

// A text of one such character as a value.
const text = "π";
const list = [text, "中", "π", made, cut];
console.log(
  list.indexOf("π"),
  list.lastIndexOf(chosen),
  list.includes("中"),
  text === chosen,
  text + chosen + made,
  [...new Set(list)].join(),
);
console.log(
  text.charAt(0) === text,
  "aπb".charAt(1) === text,
  cut === chosen,
  "aπb".slice(1, 2) === "π",
  "aπb".substring(1, 2),
  made === text,
  made.codePointAt(0),
);
const map = new Map([[text, 1]]);
map.set(cut, 2);
map.set(made, 3);
map.set("中", 4);
console.log(map.size, map.get(chosen), [...map.keys()].join());

// Members of a class under such names, and what is taken apart.
class Circle {
  π = 3.14;
  static 中 = "middle";
  get ω() {
    return this.π * 2;
  }
  λ() {
    return "λ";
  }
}
const circle = new Circle();
console.log(
  Object.keys(circle).join(),
  circle.ω,
  Circle.中,
  circle.λ(),
  circle.λ.name,
  circle.λ.name === "λ",
  JSON.stringify(circle),
  JSON.stringify(object),
);
console.log(Object.getOwnPropertyNames(Circle.prototype).join(), Object.getOwnPropertyNames(Circle).includes("中"));
const { π, ...rest } = object;
console.log(π, Object.keys(rest).join(), rest.中);

function ω() {
  return ω.name;
}
console.log(ω(), ω.name.length, ω.name === "ω");

// Many times, so that each way runs in every copy of its code.
let sum = 0;
for (let i = 0; i < 3000; i++) {
  const key = i % 3 === 0 ? "π" : i % 3 === 1 ? String.fromCharCode(20013) : "aπb"[1];
  sum += object[key] + (Object.keys(object)[i % 2] === key ? 10 : 0) + (key in copy ? 100 : 0);
}
console.log(sum);
