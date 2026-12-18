const decorate = () => {};
const tryIt = (name, make) => {
  try {
    make();
    console.log(name, "no throw");
  } catch (error) {
    console.log(name, error.name);
  }
};
tryIt("static field", () => {
  @decorate class B {
    static [B] = 0;
  }
});
tryIt("method", () => {
  @decorate class B {
    [B]() {}
  }
});
tryIt("member of the class", () => {
  @decorate class B {
    get [B.name]() {}
  }
});
tryIt("class expression", () => {
  return (
    @decorate class B {
      static [B] = 0;
    }
  );
});
tryIt("read later", () => {
  let read;
  @decorate class B {
    [((read = () => B), "key")]() {}
    static again = B;
  }
  console.log(read() === B, B.again === B);
});
tryIt("a class inside", () => {
  @decorate class B {
    static inner = class {
      [B.name]() {}
    };
  }
});
