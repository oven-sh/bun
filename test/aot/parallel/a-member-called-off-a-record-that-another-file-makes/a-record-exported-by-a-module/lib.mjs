export const lib = {
  add(a, b) {
    return (a + b) | 0;
  },
  low: a => a & 15,
  rate: 3,
};
