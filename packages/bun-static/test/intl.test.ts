import { describe, test } from "bun:test";
import { expectSameAsBun, hasTier } from "./comparing";

describe.concurrent.skipIf(!hasTier)("Intl without the engine", () => {
  test("numbers and plurals", () => expectSameAsBun("intl/numbers.js"));
  test("dates", () => expectSameAsBun("intl/dates.js", [{}, { TZ: "America/Sao_Paulo" }]));
  test("order, names and locales", () => expectSameAsBun("intl/text.js"));
});
