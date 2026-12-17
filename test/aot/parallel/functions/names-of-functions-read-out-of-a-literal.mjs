// A function has the name of the place it is written in, also where the literal around it is only there to be read from.
const property = { key: () => {} }.key;
const element = [function () {}][0];
const aClass = { Key: class {} }["Key"];
console.log(JSON.stringify([property.name, element.name, aClass.name, { key: () => {} }.key.name]));
