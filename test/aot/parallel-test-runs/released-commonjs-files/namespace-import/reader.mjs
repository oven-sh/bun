import * as gauge from "./gauge.cjs";
export const read = () => [gauge.word, gauge.bump(), Object.keys(gauge).join("+")].join();
export const space = gauge;
