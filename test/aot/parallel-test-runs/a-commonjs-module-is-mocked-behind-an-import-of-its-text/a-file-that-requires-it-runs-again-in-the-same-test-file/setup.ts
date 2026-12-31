import { mock } from "bun:test";
mock.module("./rate.cjs", () => ({ rate: () => "set1", tag: "set1" }));
export {};
