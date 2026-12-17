import { expect, it } from "vitest";
import { isRunSession, projectRoute, runPace } from "../run-route";

it("uses active time and the selected distance unit", () => {
  expect(runPace(300, 1000, "km")).toBe("5:00/km");
  expect(runPace(300, 1609.344, "mi")).toBe("5:00/mi");
  expect(runPace(10, 0, "km")).toBe("—");
});

it("only identifies the matching recorded session", () => {
  expect(isRunSession('{"runId":"a"}', "a")).toBe(true);
  expect(isRunSession('{"runId":"b"}', "a")).toBe(false);
  expect(isRunSession("invalid", "a")).toBe(false);
});

it("fits a north-up track across the date line and handles stationary readings", () => {
  const a = { lat: 0, lon: 179.99 };
  expect(projectRoute([a,a])).toEqual([]);
  const [start,end] = projectRoute([a,{lat: 0.01,lon:-179.99}]);
  expect(start!.x).toBeCloseTo(12);
  expect(end!.x).toBeCloseTo(308);
  expect(start!.y).toBeGreaterThan(end!.y);
});
