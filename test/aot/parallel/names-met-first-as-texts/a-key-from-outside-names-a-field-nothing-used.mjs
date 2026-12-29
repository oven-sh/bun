// A key from outside names a field that nothing has used: in the executable neither the key nor the name has an atom when the question comes. Only the first question under a name meets that, so every name is asked once: each of the four questions has a field and a key of its own. They are a read, `in`, a read through an object below, and hasOwnProperty.
// Env: K1=fieldReadFirst
// Env: K2=fieldAskedWithIn
// Env: K3=fieldReadBelow
// Env: K4=fieldAskedForOwn
const read = { fieldReadFirst: 3 };
const asked = { fieldAskedWithIn: 3 };
const above = { fieldReadBelow: 3 };
const own = { fieldAskedForOwn: 3 };
console.log(read[process.env.K1], process.env.K2 in asked, Object.create(above)[process.env.K3], Object.prototype.hasOwnProperty.call(own, process.env.K4));
