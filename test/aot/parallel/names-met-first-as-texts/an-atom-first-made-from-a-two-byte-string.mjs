// Two names of the program are first made atoms from strings of two-byte characters, before the program uses them. The fields are then found by name, by key, under the literal and in the list of own names.
// Reflect.defineProperty() makes the atoms: an executable calls the engine's own function for it, and that makes the atom from the string of a key, as an 8-bit copy. So both calls stand in front of everything that names the fields.
// Env: K1=late
// Env: K2=aNameOfMoreThanSixteenCharacters
const k = Buffer.from(process.env.K1, "utf16le").toString("utf16le");
const longer = Buffer.from(process.env.K2, "utf16le").toString("utf16le");
Reflect.defineProperty({}, k, { value: 0 });
Reflect.defineProperty({}, longer, { value: 0 });
const o = { late: 3, aNameOfMoreThanSixteenCharacters: 4 };
const lit = "late";
console.log(o[k], o.late, k in o, lit === k, lit + "!", lit.charCodeAt(1), Object.keys(o)[0] === k);
console.log(o[longer], o.aNameOfMoreThanSixteenCharacters, longer in o, Object.keys(o)[1] === longer);
