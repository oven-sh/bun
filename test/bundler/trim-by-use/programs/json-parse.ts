console.log(JSON.parse('{"a":[1,2,{"b":null}],"c":"\\u00e9","d":-1.5e3}'));
console.log(JSON.parse('[1,"2",[3]]', (key, value) => (typeof value === "number" ? value * 2 : value)));
for (const text of ["{", "[1,]", '"\n"', ""]) {
  try {
    JSON.parse(text);
  } catch (error) {
    console.log((error as Error).name, (error as Error).message);
  }
}
