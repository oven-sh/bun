// new Blob() runs the iterator of its parts and the toString() of what that yields. An array is read by index, which its overload relies on.
const calls = [];
const part = text => ({
  toString() {
    calls.push(text);
    return text;
  },
});

const iterable = {
  *[Symbol.iterator]() {
    yield part("a");
    yield "b";
  },
};
console.log(await new Blob(iterable).text(), calls.join());

const array = [part("c"), "d"];
array[Symbol.iterator] = function* () {
  calls.push("iterator");
};
console.log(await new Blob(array).text(), calls.join());
