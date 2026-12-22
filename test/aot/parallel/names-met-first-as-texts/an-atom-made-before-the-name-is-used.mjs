// JSON.parse makes an atom of a name before the program uses its own field of that name: the field is found under the parsed key, and the name that the object lists is that key.
const parsed = JSON.parse('{"late":1}');
const early = Object.keys(parsed)[0];
const o = { late: 3 };
console.log(o.late, early in o, o[early], Object.keys(o)[0] === early);
