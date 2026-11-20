import { describe, expect, test } from "bun:test";
import { buildFuelDateFilter } from "./fuel-date";

describe("buildFuelDateFilter", () => {
  test("uses inclusive India-time start and exclusive next-day end", () => {
    const filter = buildFuelDateFilter("2026-11-04", "2026-11-18");

    expect(filter?.$gte?.toISOString()).toBe("2026-11-03T18:30:00.000Z");
    expect(filter?.$lt?.toISOString()).toBe("2026-11-18T18:30:00.000Z");
  });

  test("supports a single selected day", () => {
    const filter = buildFuelDateFilter("2026-11-04", "2026-11-04");

    expect(filter?.$gte?.toISOString()).toBe("2026-11-03T18:30:00.000Z");
    expect(filter?.$lt?.toISOString()).toBe("2026-11-04T18:30:00.000Z");
  });

  test("ignores invalid date parameters", () => {
    expect(buildFuelDateFilter("invalid", "invalid")).toBeUndefined();
  });
});
