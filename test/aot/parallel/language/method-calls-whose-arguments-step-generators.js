// The arguments of a method call may step a generator. The method is of the receiver's class, whichever class the generator's step goes on from.
const out = [];
class First {
  mark(shown) {
    return "first " + shown;
  }
}
class Second {
  mark(shown) {
    return "second " + shown;
  }
}
class Above {
  mark(shown) {
    return "above " + shown;
  }
}
class Below extends Above {
  mark(shown) {
    return "below " + shown;
  }
}
class Same extends Above {}
class Caller extends Above {
  callInLoop(count) {
    let shown = "";
    for (let i = 0; i < count; i++) {
      const steps = three();
      shown += super.mark(steps.next().value) + "!";
      steps.next();
      shown += super.mark(steps.next().value) + " ";
    }
    return shown;
  }
}
const oneOfTwo = number => (number % 2 ? new Second() : new First());
const oneOfThree = number => (number % 3 ? (number % 2 ? new Below() : new Same()) : new Above());

function* three() {
  yield 1;
  yield 2;
  yield 3;
}

function showTypes(receiver) {
  const steps = three();
  out.push(receiver.mark(typeof steps.next()), receiver.mark(typeof steps.next()));
}
function stepAside(receiver) {
  const steps = three();
  out.push(receiver.mark((steps.next(), 4)), receiver.mark((steps.next(), 5)), receiver.mark(6));
}
function inStatements(receiver) {
  const steps = three();
  out.push(receiver.mark(steps.next().value));
  out.push(receiver.mark(steps.next().value));
}
function inVariables(receiver) {
  const steps = three();
  const first = receiver.mark(steps.next().value);
  const second = receiver.mark(steps.next().value);
  out.push(first, second);
}
function inSum(receiver) {
  const steps = three();
  return (
    receiver.mark(steps.next().value) +
    ", " +
    receiver.mark(steps.next().value) +
    ", " +
    receiver.mark(steps.next().value)
  );
}
function made(holder) {
  const steps = three();
  const first = new holder.Made(steps.next().value);
  steps.next();
  return first.shown + new holder.Made(steps.next().value).shown;
}
class HoldsFirst {
  get Made() {
    return MadeFirst;
  }
}
class HoldsSecond {
  get Made() {
    return MadeSecond;
  }
}
class MadeFirst {
  constructor(value) {
    this.shown = "a" + value;
  }
}
class MadeSecond {
  constructor(value) {
    this.shown = "b" + value;
  }
}
function whileReceiverChanges(number) {
  let receiver = oneOfTwo(number);
  function* change() {
    yield 1;
    receiver = oneOfTwo(number + 1);
    yield 2;
    receiver = oneOfTwo(number);
    yield 3;
  }
  const steps = change();
  out.push(
    receiver.mark(steps.next().value),
    receiver.mark(steps.next().value),
    receiver.mark(steps.next().value),
    receiver.mark(0),
  );
}

for (let turn = 0; turn < 7; turn++) {
  for (const receiver of [oneOfTwo(turn), oneOfThree(turn)]) {
    showTypes(receiver);
    stepAside(receiver);
    inStatements(receiver);
    inVariables(receiver);
    out.push(inSum(receiver));
  }
  showTypes(oneOfTwo(turn));
  inStatements(oneOfThree(turn));
  whileReceiverChanges(turn);
  out.push(made(turn % 2 ? new HoldsFirst() : new HoldsSecond()));
}
out.push(new Caller().callInLoop(3));
Object.setPrototypeOf(Caller.prototype, Second.prototype);
out.push(new Caller().callInLoop(3));
console.log(out.join("\n"));
