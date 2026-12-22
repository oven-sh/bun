const show = value => (typeof value === "object" ? Object.prototype.toString.call(value).slice(8, -1) : typeof value);
const print = (name, values) => console.log(name, ...values.map(show));
function closure(a, b = () => arguments) {
  const before = arguments;
  {
    function arguments() {}
  }
  return [before, b(), arguments];
}
print("closure", closure(1));
function store(a, b = value => (arguments = value)) {
  {
    function arguments() {}
  }
  b(1);
  return [arguments];
}
print("store", store(1));
function notReached(a, b = () => arguments) {
  arguments = 1;
  if (!a) {
    function arguments() {}
  }
  return [b(), arguments];
}
print("not reached", notReached(1));
function inSwitch(a, b = () => arguments) {
  switch (a) {
    case 1:
      function arguments() {}
  }
  return [b(), arguments];
}
print("switch", inSwitch(1));
function inWith(a, b = () => arguments) {
  with ({}) {
    {
      function arguments() {}
    }
  }
  return [b(), arguments];
}
print("with", inWith(1));
function evaluated(a, b = () => eval("arguments")) {
  "directive";
  {
    function arguments() {}
  }
  return [b(), eval("arguments")];
}
print("eval", evaluated(1));
function pattern({ a }, b = () => arguments) {
  {
    function arguments() {}
  }
  return [b(), arguments];
}
print("pattern", pattern({}));
function parameter(arguments, b = () => arguments) {
  {
    function arguments() {}
  }
  return [b(), arguments];
}
print("parameter", parameter(1));
function* generator(a, b = value => (arguments = value)) {
  b(1);
  const before = arguments;
  {
    function arguments() {}
  }
  b(2);
  yield [before, arguments];
}
print("generator", generator(1).next().value);
function around(a, b = () => arguments) {
  const arrow = () => {
    {
      function arguments() {}
    }
    return arguments;
  };
  arguments = 1;
  return [arrow(), b(), arguments];
}
print("arrow", around(1));
const object = {
  method(a, b = () => arguments) {
    {
      function arguments() {}
    }
    return [b(), arguments];
  },
};
print("method", object.method(1));
async function withoutAwait(a, b = () => arguments) {
  {
    function arguments() {}
  }
  return [b(), arguments];
}
async function withAwait(a, b = () => arguments) {
  await 0;
  {
    function arguments() {}
  }
  return [b(), arguments];
}
withoutAwait(1)
  .then(values => print("async", values))
  .then(() => withAwait(1))
  .then(values => print("await", values));
