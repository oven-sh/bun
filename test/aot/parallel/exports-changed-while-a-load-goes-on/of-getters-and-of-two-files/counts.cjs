let reads = 0;
module.exports = {
  get first() {
    return ++reads;
  },
};
