// The module mocks itself, in front of a top-level await.
import { test } from "bun:test";
import { rate } from "./tax";
test("a", () => console.log("a", rate));
