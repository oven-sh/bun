import { mock } from "bun:test";
mock.module("rate-kit", () => ({ rate: () => "set1", tag: "set1" }));
export {};
