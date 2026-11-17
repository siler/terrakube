import { InfracostContext, JobStep } from "../types";

// The context payload has no schema upstream, so any object is surfaced as-is.
const isInfracostContext = (value: unknown): value is InfracostContext => typeof value === "object" && value !== null;

/** The newest step's Infracost result in a job context, else any prefixed one, else the legacy `infracost` key. */
export function extractInfracostFromContext(
  data: Record<string, unknown> | undefined | null,
  steps?: JobStep[]
): InfracostContext | undefined {
  if (!data || typeof data !== "object") {
    return undefined;
  }
  if (steps && steps.length > 0) {
    const sorted = [...steps].sort((a, b) => (b.stepNumber ?? 0) - (a.stepNumber ?? 0));
    for (const step of sorted) {
      if (!step?.id) continue;
      const candidate = data[`infracost/${step.id}`];
      if (isInfracostContext(candidate)) {
        return candidate;
      }
    }
  }
  let matchedPrefixed: InfracostContext | undefined;
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith("infracost/") && isInfracostContext(value)) {
      matchedPrefixed = value;
    }
  }
  if (matchedPrefixed) {
    return matchedPrefixed;
  }
  const legacy = data.infracost;
  return isInfracostContext(legacy) ? legacy : undefined;
}

/** A string that changes whenever anything the cost panel shows changes. */
export function infracostFingerprint(ctx: InfracostContext | undefined): string {
  if (!ctx) return "";
  return [
    ctx.status ?? "",
    ctx.timeGenerated ?? "",
    ctx.currency ?? "",
    String(ctx.totalMonthlyCost ?? ""),
    String(ctx.pastTotalMonthlyCost ?? ""),
    String(ctx.diffTotalMonthlyCost ?? ""),
    ctx.shareUrl ?? "",
    ctx.errorMessage ?? "",
    String(Boolean(ctx.truncated)),
    String(ctx.summary?.totalDetectedResources ?? ""),
    String(ctx.summary?.totalSupportedResources ?? ""),
    String(ctx.summary?.totalUnsupportedResources ?? ""),
    String(ctx.summary?.totalNoPriceResources ?? ""),
    String(ctx.projects?.length ?? 0),
  ].join("|");
}
