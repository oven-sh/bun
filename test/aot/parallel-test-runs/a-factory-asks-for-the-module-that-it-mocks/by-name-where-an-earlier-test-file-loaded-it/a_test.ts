import { test } from "bun:test";
import { fee } from "./fee";
import { rate } from "./tax";
test("a", () => console.log("a", rate(), fee()));
