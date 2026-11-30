import { graphql } from "@/domain/generated/graphql";
import { apiGraphQL } from "@/modules/api/apiWrapper";
import { auxiliaryGraphqlRequest, connectionNodes } from "@/modules/api/graphqlRequest";
import { RUN_POLICY_WINDOW_DAYS, createdWithin } from "./jobWindow";
import quoteRsql from "./utils/quoteRsql";

export type PolicyResult = "FAILED" | "WARNING" | "OVERRIDDEN" | "EXEMPTED" | "PASSED";

// The worst result of a run is the one a person needs to see: a run can have one evaluation per plan step.
const SEVERITY: PolicyResult[] = ["FAILED", "WARNING", "OVERRIDDEN", "EXEMPTED", "PASSED"];

export function worstResult(statuses: string[]): PolicyResult | null {
  return SEVERITY.find((result) => statuses.includes(result)) ?? null;
}

const RunPolicyResults = graphql(`
  query RunPolicyResults($orgId: String!, $filter: String) {
    organization(ids: [$orgId]) {
      edges {
        node {
          job(filter: $filter) {
            edges {
              node {
                id
                policyEvaluation {
                  edges {
                    node {
                      status
                      override {
                        edges {
                          node {
                            id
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
      }
    }
  }
`);

/**
 * The policy result of each run of a workspace, by run id. A run without an evaluation (policies did not apply, or
 * it never planned) is left out. Job is not paginated by Elide, so the filter is what bounds this: only the runs of
 * the last {@link RUN_POLICY_WINDOW_DAYS} days are read, and an older run is shown without a policy result.
 */
export async function listRunPolicyResults(orgId: string, workspaceId: string): Promise<Record<string, PolicyResult>> {
  const result = await apiGraphQL(
    () =>
      auxiliaryGraphqlRequest(RunPolicyResults, {
        orgId,
        filter: `workspace.id==${quoteRsql(workspaceId)};${createdWithin(RUN_POLICY_WINDOW_DAYS)}`,
      }),
    { requireAuth: true }
  );
  if (result.isError) throw new Error(result.error?.message ?? "The request failed");
  const jobs = connectionNodes(connectionNodes(result.data.organization)[0]?.job);
  const results: Record<string, PolicyResult> = {};
  jobs.forEach((job) => {
    // The API never stores OVERRIDDEN: an override is a record on an evaluation whose status is then set to PASSED, so
    // an evaluation that has one is read as overridden, or a run whose violation someone let through looks like a pass.
    const statuses = connectionNodes(job.policyEvaluation).map((evaluation) =>
      connectionNodes(evaluation.override).length > 0 ? "OVERRIDDEN" : String(evaluation.status)
    );
    const worst = worstResult(statuses);
    if (worst) results[String(job.id)] = worst;
  });
  return results;
}
