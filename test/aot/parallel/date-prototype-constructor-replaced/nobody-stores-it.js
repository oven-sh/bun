// Nothing in the program stores under constructor on Date.prototype: every date names the built-in Date, and it is constructed off a date.
function again(date) {
  return new date.constructor(date.getTime() + 1);
}
let same = 0;
let date = new Date(0);
for (let turn = 0; turn < 1000; turn++) {
  date = again(date);
  if (date.constructor === Date) same++;
}
console.log(same, date.getTime(), date.constructor.name, Date.prototype.constructor === Date);
