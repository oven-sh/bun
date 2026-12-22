const words = JSON.parse('["alpha","bee","c","delta é","中文","x7"]');
const said = [];
for (const count of [1, 2, 15, 16, 17, 31, 32, 33, 40])
  for (const piece of words) {
    const list = Array.from({ length: count }, (_, at) => "<li>" + piece + at + "</li>");
    const flat = list.map(one => one.slice(0));
    const mixed = list.map((one, at) => (at % 5 === 4 ? at : at % 7 === 6 ? null : at % 11 === 10 ? at / 3 : one));
    for (const between of ["", ",", ", ", "中"]) {
      const joined = list.join(between);
      said.push(joined.length, Bun.hash(joined + flat.join(between) + "/" + mixed.join(between)).toString(36));
    }
    const long = list.map(one => one.repeat(20));
    const edge = list.map((_, at) => "x".repeat(at === 0 ? 1024 - count + 1 : 1));
    said.push(
      long.join("").length,
      Bun.hash(long.join(";")).toString(36),
      Bun.hash(edge.join("") + edge.concat("y").join("")).toString(36),
    );
  }
console.log(said.join("\n"));
