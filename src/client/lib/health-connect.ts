import { HealthConnectSummarySchema, type HealthConnectSummary } from "../../shared/health-connect";

export function healthSummary(structure: string) {
  if (!structure?.includes('"healthConnect"')) return;
  try {
    return HealthConnectSummarySchema.safeParse(JSON.parse(structure)?.healthConnect).data;
  } catch {
    return undefined;
  }
}

export function healthProviderName(summary: HealthConnectSummary) {
  return summary.provider === "google" ? "Google Health" : "Health Connect";
}
