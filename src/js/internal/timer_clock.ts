// The clock that timers run on, which is internalBinding("timers") in Node.
const getLibuvNow: () => number = $bindgen("Timer.bind.ts", "timerClockMs");

export default { getLibuvNow };
