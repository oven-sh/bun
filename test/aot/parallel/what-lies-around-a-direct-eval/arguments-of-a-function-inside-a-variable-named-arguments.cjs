const show = (name, run) => {
  let result;
  try {
    result = run();
  } catch (error) {
    result = error.name;
  }
  console.log(name, result);
};

show("rest", () => {
  const { arguments } = { arguments: 11 };
  return (function (...x) {
    return eval("arguments.length");
  })(4);
});
show("a constant", () => {
  const arguments = 11;
  return (function (...x) {
    return eval("arguments.length");
  })(4);
});
show("default", () => {
  let arguments = 11;
  return (function (x = 1) {
    return eval("arguments.length");
  })(4);
});
show("pattern", () => {
  let { arguments } = { arguments: 11 };
  return (function ({ x }) {
    return eval("arguments.length");
  })({});
});
show("class", () => {
  const arguments = class {};
  return (function ({ x }) {
    return eval("arguments.length");
  })({});
});
show("method", () => {
  const { arguments } = { arguments: 11 };
  return {
    method(...x) {
      return eval("arguments.length");
    },
  }.method(4);
});
show("arrow inside", () => {
  let arguments = 11;
  return (function (...x) {
    return (() => eval("arguments.length"))();
  })(4);
});
show("stored", () => {
  let arguments = 11;
  const inner = function (...x) {
    eval("arguments = 5");
    return arguments;
  };
  return [inner(4), arguments];
});
show("in a parameter", () => {
  let arguments = 11;
  return (function (x = eval("arguments.length")) {
    return x;
  })();
});
show("simple parameters", () => {
  let arguments = 11;
  return (function (x) {
    return eval("arguments.length");
  })(4);
});
show("arrow", () => {
  const { arguments } = { arguments: 11 };
  return ((...x) => eval("arguments"))(4);
});
show("a parameter of the name", () => {
  let arguments = 11;
  return (function (...arguments) {
    return eval("arguments");
  })(4, 5);
});
