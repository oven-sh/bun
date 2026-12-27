const numbers = {
  [Symbol.iterator]() {
    let steps = 0;
    return {
      next: () => ({
        get done() {
          return steps++ > 1;
        },
        value: steps,
      }),
    };
  },
};
console.log(new Set(numbers).size);
Promise.all(numbers).then(values => console.log(String(values)));
