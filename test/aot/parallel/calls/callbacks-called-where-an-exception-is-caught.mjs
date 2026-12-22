function Sealed() {
  this.name = "n";
}
Sealed.prototype.step = function (name) {
  this.name = name;
  return 1;
};
const loops = {
  caught(list, log) {
    let s = 0;
    for (let i = 0; i < list.length; i++) {
      try {
        s += list[i].step(3);
      } catch (error) {
        log(error.constructor.name);
        s += 10;
      }
    }
    return s;
  },
  deep(list, log) {
    const inner = o => {
      try {
        return o.step(5);
      } catch (error) {
        log(error.name);
        return 100;
      }
    };
    let s = 0;
    for (const o of list) s += inner(o);
    return s;
  },
  thrown(list, log) {
    for (const o of list) {
      log(o.name);
      o.step(4);
    }
    return 0;
  },
};
const rounds = +(process.argv[2] ?? 3);
for (let r = 0; r < rounds; r++) {
  for (const name of Object.keys(loops)) {
    const list = [new Sealed(), Object.freeze(new Sealed()), new Sealed(), Object.freeze(new Sealed())];
    const said = [];
    let answer;
    try {
      answer = loops[name](list, text => {
        said.push(text);
      });
    } catch (error) {
      answer = error.constructor.name;
    }
    console.log(name, answer, said.join());
  }
}
