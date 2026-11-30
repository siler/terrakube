import { graphql } from "@/domain/generated/graphql";
import { apiGraphQL } from "@/modules/api/apiWrapper";
import { auxiliaryGraphqlRequest, connectionNodes } from "@/modules/api/graphqlRequest";
import { ApiResponse } from "@/modules/api/types";
import quoteRsql from "./utils/quoteRsql";
import { DRIFT_WINDOW_DAYS, createdWithin } from "./jobWindow";

export type DriftCheck = {
  id: string;
  createdDate?: string;
  result: "drift" | "clean";
  add: number | null;
  change: number | null;
  destroy: number | null;
};

const DriftChecks = graphql(`
  query DriftChecks($orgId: String!, $filter: String) {
    organization(ids: [$orgId]) {
      edges {
        node {
          job(sort: "-createdDate", filter: $filter) {
            edges {
              node {
                id
                createdDate
                driftResult
                planAdd
                planChange
                planDestroy
              }
            }
          }
        }
      }
    }
  }
`);

/**
 * The drift checks of a workspace, newest first: the scheduled plan-only runs the API marked as checks.
 * Only the last {@link DRIFT_WINDOW_DAYS} days are read. No first/after: Job's read permission is evaluated in memory, so Elide rejects them ("Cannot paginate job").
 */
export async function listDriftChecks(
  organizationId: string,
  workspaceId: string,
  limit = 10
): Promise<ApiResponse<DriftCheck[]>> {
  const result = await apiGraphQL(
    () =>
      auxiliaryGraphqlRequest(DriftChecks, {
        orgId: organizationId,
        filter: `workspace.id==${quoteRsql(workspaceId)};driftResult=isnull=false;${createdWithin(DRIFT_WINDOW_DAYS)}`,
      }),
    { requireAuth: true }
  );
  if (result.isError) {
    return { isError: true, responseCode: result.responseCode, error: result.error };
  }
  const jobs = connectionNodes(connectionNodes(result.data.organization)[0]?.job);
  return {
    isError: false,
    responseCode: result.responseCode,
    data: jobs.slice(0, limit).map((job) => ({
      id: String(job.id ?? ""),
      createdDate: job.createdDate ?? undefined,
      // The page renders anything but drift as clean.
      result: job.driftResult === "drift" ? "drift" : "clean",
      add: job.planAdd ?? null,
      change: job.planChange ?? null,
      destroy: job.planDestroy ?? null,
    })),
  };
}
