class Late {
  constructor(value, fills) {
    this.early = 1;
    if (fills) this.laidLate = value;
  }
}
module.exports = { Late };
