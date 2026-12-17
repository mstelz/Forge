import { expect, it } from "vitest";
import { healthProviderName, healthSummary } from "../health-connect";

it("recognizes an imported workout even without optional metrics", () => {
  const healthConnect = { kind: "strength", source: "example.health", distanceM: null, avgHeartRate: null, durationSec: 600 };
  expect(healthSummary(JSON.stringify({ blocks: [], healthConnect }))).toEqual(healthConnect);
});

it("keeps native sessions and malformed metadata out of the import view", () => {
  for (const input of ['{"blocks":[]}', '{"healthConnect":', '{"healthConnect":{"kind":"run"}}']) {
    expect(healthSummary(input)).toBeUndefined();
  }
});

it("labels Google imports separately from legacy phone imports", () => {
  const run = { kind: "run", source: "example.health", distanceM: 2000, avgHeartRate: 145, durationSec: 700 };
  const summary = (provider?: string) => healthSummary(JSON.stringify({ healthConnect: { ...run, provider } }))!;
  expect(healthProviderName(summary())).toBe("Health Connect");
  expect(healthProviderName(summary("google"))).toBe("Google Health");
});
