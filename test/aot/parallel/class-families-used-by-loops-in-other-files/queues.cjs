class Queue {
  constructor() {
    this.items = [1, 2, 3];
  }
  isDrained() {
    return this.items.length === 0;
  }
  drainOne() {
    return this.items.pop();
  }
}
class Countdown {
  constructor() {
    this.number = 5;
  }
  isDrained() {
    return this.number === 0;
  }
  drainOne() {
    return this.number--;
  }
}
exports.makeQueue = isCountdown => (isCountdown ? new Countdown() : new Queue());
