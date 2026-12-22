import { word, bump } from "./gauge.cjs";
export const read = () => [word, bump()].join();
export const space = null;
