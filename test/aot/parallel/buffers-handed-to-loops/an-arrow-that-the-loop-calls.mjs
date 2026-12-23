// The loop is built for views of every kind, and what arrives is a Buffer that nobody changes.
// STATISTIC: ViewsOfCalleesToldApart >= 1
const step = (i, key, data) => {
  data[i] ^= key[i & 3];
};
const mask = {
  apply(key, data) {
    for (let i = 0; i < data.length; i++) step(i, key, data);
    return data;
  },
};
console.log(mask.apply([1, 2, 3, 4], Buffer.from([5, 6])).join());
