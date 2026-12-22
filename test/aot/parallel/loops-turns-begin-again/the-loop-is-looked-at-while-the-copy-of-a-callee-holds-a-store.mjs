function bodyOfTheProgram() {
  // assign by call of a source (beside others) onto a made in a function; above it then: setter that deletes.
  function make() {
    return { x: 1, y: 2 };
  }
  const kept = [];
  function handedOn(o) {
    return o;
  }
  function assignTo(t, s) {
    return Object.assign(t, s);
  }
  const evil = {
    set z(v) {
      delete this.x;
    },
  };
  function use(p) {
    return "z" in p;
  }
  const record = make();
  try {
    Object.assign.call(null, record, { y: 3, ["__proto__"]: evil, w: 4 });
    record.z = 1;
  } catch (error) {
    console.log(error.constructor.name);
  }
  try {
    console.log(use(record));
  } catch (error) {
    console.log(error.constructor.name);
  }
}
for (let roundOfTheProgram = 0; roundOfTheProgram < 200; roundOfTheProgram++) bodyOfTheProgram();
