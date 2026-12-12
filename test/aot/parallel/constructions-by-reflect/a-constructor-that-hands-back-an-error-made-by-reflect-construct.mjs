// A constructor that hands back what Reflect.construct made of Error under its own new.target leaves no frame of its own: the error still has its stack.
const unseen = x => [x][JSON.parse("0")], construct = unseen(Reflect.construct), E = unseen(Error);
function T() { return construct(E, ["x"], new.target && T || T); }
T.prototype = Object.create(Error.prototype);
function Plain() { return construct(E, ["plain"], Plain); }
Plain.prototype = Object.create(Error.prototype);
function X() { return construct(E, ["deeper"], Y); }
function Y() { return [construct(X, [])][0]; }
Y.prototype = Object.create(Error.prototype);
const made = [construct(T, []), new (unseen(T.bind(null)))(), new (new Proxy(T, {}))(), construct(Plain, []), construct(Y, [])];
for (const error of made) console.log(typeof error.stack, String(error.stack).split("\n")[0], /\bX\b/.test(String(error.stack)));
