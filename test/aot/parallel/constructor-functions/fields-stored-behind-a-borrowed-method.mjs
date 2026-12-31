// A built-in method that a constructor borrows with call() or apply() returns, and fills no field of the new object.
const hasOwn = {}.hasOwnProperty, join = [].join;

class ReadEarly {
  constructor() {
    hasOwn.call(this, "name");
    this.show();
    this.name = "n" + process.argv.length;
  }
  show() { console.log(this.name?.length); }
}
new ReadEarly().show();

function StoredOnOneWay(stores) {
  join.apply(this, ["-"]);
  if (stores) this.count = 2;
}
console.log(new StoredOnOneWay(false).count, new StoredOnOneWay(true).count);

class FilledByFirstMethod {
  init() {
    hasOwn.call(this, "size");
    console.log(this.size);
    this.size = 3;
  }
}
function make() {
  const made = new FilledByFirstMethod();
  made.init();
  return made;
}
console.log(make().size);
