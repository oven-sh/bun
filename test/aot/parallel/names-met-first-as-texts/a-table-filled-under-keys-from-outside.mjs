// A table with one written field is filled under keys that JSON.parse made, and one of them is the name of that field. Only this program has that name, so nothing has asked for it before that store: it lands in the field and not beside it.
const table = { fieldWrittenFirst: 1 };
const names = Object.keys(JSON.parse('{"alpha":0,"beta":0,"gamma":0,"fieldWrittenFirst":0,"delta":0}'));
for (let i = 0; i < names.length; i++) table[names[i]] = i + 10;
delete table[names[1]];
const k = names[3];
console.log(table[k], table.fieldWrittenFirst, k in table, Object.keys(table).join(), table[names[0]], table[names[1]]);
