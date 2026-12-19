// The name of a class holds the class, and then what its decorator returns. One call of a closure reads both.
class Replacement {
  static tag = "replacement";
}
function* define(): Generator<any, void, any> {
  const readAround = () => {
    const before = Decorated;
    steps.next(() => Replacement);
    console.log(before.tag, Decorated.tag);
  };
  @(yield readAround)
  class Decorated {
    static tag = "original";
  }
}
const steps = define();
steps.next().value();
