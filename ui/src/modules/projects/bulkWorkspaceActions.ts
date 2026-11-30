import { mapWithLimit } from "@/modules/utils/mapWithLimit";
// The auxiliary client keeps a failure local: the default client would replace the whole page with the API error
// screen for one workspace that failed, hiding the per-workspace report below.
import { axiosAuxiliary } from "@/config/axiosConfig";
import { graphql } from "@/domain/generated/graphql";
import { apiGraphQL } from "@/modules/api/apiWrapper";
import { auxiliaryGraphqlRequest, connectionNodes } from "@/modules/api/graphqlRequest";
import quoteRsql from "@/modules/workspaces/utils/quoteRsql";
import workspaceService from "@/modules/workspaces/workspaceService";
import { failureReason, failureStatus } from "./requestFailure";

export type BulkOutcome = { succeeded: string[]; failed: { id: string; reason: string }[] };

function reasonFor(error: unknown): string {
  const status = failureStatus(error);
  if (status === 403 || status === 404) return "You do not have permission to change this workspace or project";
  return failureReason(error) ?? "Unknown error";
}

// A bulk action on many workspaces must not start all its requests together.
const MAX_PARALLEL_CHANGES = 5;

// Applies one change per workspace and reports each result, so one failure never hides the others.
async function runBulk(ids: string[], apply: (id: string) => Promise<void>): Promise<BulkOutcome> {
  const results = await mapWithLimit(ids, MAX_PARALLEL_CHANGES, (id) => apply(id));
  const outcome: BulkOutcome = { succeeded: [], failed: [] };
  results.forEach((result, index) => {
    if (result.status === "fulfilled") outcome.succeeded.push(ids[index]);
    else outcome.failed.push({ id: ids[index], reason: reasonFor(result.reason) });
  });
  return outcome;
}

export function moveWorkspaces(orgId: string, ids: string[], projectId: string): Promise<BulkOutcome> {
  return runBulk(ids, (id) => workspaceService.assignWorkspaceToProject(orgId, id, projectId));
}

export function removeWorkspacesFromProject(orgId: string, ids: string[]): Promise<BulkOutcome> {
  return runBulk(ids, (id) => workspaceService.removeWorkspaceFromProject(orgId, id));
}

const JSON_API = { "Content-Type": "application/vnd.api+json" };

// Workspaces that already carry the tag are skipped, so applying it twice never duplicates a binding.
export function addTagToWorkspaces(
  orgId: string,
  workspaces: { id: string; tags?: { tagId: string }[] }[],
  tagId: string,
  value?: string
): Promise<BulkOutcome> {
  const needed = workspaces.filter((workspace) => !workspace.tags?.some((binding) => binding.tagId === tagId));
  return runBulk(
    needed.map((workspace) => workspace.id),
    async (id) => {
      await axiosAuxiliary.post(
        `organization/${orgId}/workspace/${id}/workspaceTag`,
        { data: { type: "workspacetag", attributes: { tagId, value: value?.trim() || null } } },
        { headers: JSON_API }
      );
    }
  );
}

export function setWorkspacesLocked(orgId: string, ids: string[], locked: boolean): Promise<BulkOutcome> {
  return runBulk(ids, async (id) => {
    await axiosAuxiliary.patch(
      `organization/${orgId}/workspace/${id}`,
      { data: { type: "workspace", id, attributes: { locked } } },
      { headers: JSON_API }
    );
  });
}

// One run per workspace from the chosen template, on the workspace's own branch. The runs are independent: a
// workspace that cannot start one (no permission, locked) fails alone and the rest still start.
export function planWorkspaces(orgId: string, ids: string[], templateId: string): Promise<BulkOutcome> {
  return runBulk(ids, async (id) => {
    await axiosAuxiliary.post(
      `organization/${orgId}/job`,
      {
        data: {
          type: "job",
          attributes: { templateReference: templateId, via: "UI" },
          relationships: { workspace: { data: { type: "workspace", id } } },
        },
      },
      { headers: JSON_API }
    );
  });
}

// hardViolations and softViolations are what the run's policy check found: a run with either is for a person to look at.
// add, change and destroy are what the plan of the run will do, null when the run has no plan summary (an older run).
export type WaitingRun = {
  jobId: string;
  workspaceId: string;
  hardViolations: number;
  softViolations: number;
  add: number | null;
  change: number | null;
  destroy: number | null;
};

export type PlanTotals = { add: number; change: number; destroy: number; withoutSummary: number };

// What approving these runs will do in all, and how many of them have no summary to count.
export function planTotals(runs: Pick<WaitingRun, "add" | "change" | "destroy">[]): PlanTotals {
  const totals: PlanTotals = { add: 0, change: 0, destroy: 0, withoutSummary: 0 };
  for (const run of runs) {
    if (run.add === null || run.change === null || run.destroy === null) {
      totals.withoutSummary += 1;
      continue;
    }
    totals.add += run.add;
    totals.change += run.change;
    totals.destroy += run.destroy;
  }
  return totals;
}

const WaitingRuns = graphql(`
  query WaitingRuns($orgId: String!, $filter: String) {
    organization(ids: [$orgId]) {
      edges {
        node {
          job(filter: $filter) {
            edges {
              node {
                id
                planAdd
                planChange
                planDestroy
                workspace {
                  edges {
                    node {
                      id
                    }
                  }
                }
                policyEvaluation {
                  edges {
                    node {
                      hardMandatoryViolations
                      softMandatoryViolations
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`);

// The runs of these workspaces that are waiting for someone to approve them.
export async function findWaitingRuns(orgId: string, workspaceIds: string[]): Promise<WaitingRun[]> {
  if (workspaceIds.length === 0) return [];
  const ids = workspaceIds.map(quoteRsql).join(",");
  const result = await apiGraphQL(
    async () => {
      const data = await auxiliaryGraphqlRequest(WaitingRuns, {
        orgId,
        filter: `status=='waitingApproval';workspace.id=in=(${ids})`,
      });
      return connectionNodes(connectionNodes(data.organization)[0]?.job);
    },
    { requireAuth: true }
  );
  if (result.isError) throw new Error(result.error?.message ?? "Runs waiting for approval could not be listed");
  return result.data.flatMap((job): WaitingRun[] => {
    const workspaceId = connectionNodes(job.workspace)[0]?.id;
    if (!workspaceId) {
      return [];
    }
    const evaluations = connectionNodes(job.policyEvaluation);
    return [
      {
        jobId: String(job.id ?? ""),
        workspaceId,
        hardViolations: evaluations.reduce((total, each) => total + (each.hardMandatoryViolations ?? 0), 0),
        softViolations: evaluations.reduce((total, each) => total + (each.softMandatoryViolations ?? 0), 0),
        add: job.planAdd ?? null,
        change: job.planChange ?? null,
        destroy: job.planDestroy ?? null,
      },
    ];
  });
}

export function approveRuns(orgId: string, jobIds: string[]): Promise<BulkOutcome> {
  return runBulk(jobIds, async (jobId) => {
    await axiosAuxiliary.patch(
      `organization/${orgId}/job/${jobId}`,
      { data: { type: "job", id: jobId, attributes: { status: "approved" } } },
      { headers: JSON_API }
    );
  });
}
