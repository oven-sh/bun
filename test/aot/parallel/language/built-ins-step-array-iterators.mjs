const numbers = {
  [Symbol.iterator]() {
    return [1, 2].values();
  },
};
Promise.all(numbers).then(values => console.log(String(values)));
