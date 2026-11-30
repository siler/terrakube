import { graphql } from "@/domain/generated/graphql";
import { apiGraphQL } from "@/modules/api/apiWrapper";
import { auxiliaryGraphqlRequest, connectionNodes } from "@/modules/api/graphqlRequest";
import { StatusCounts } from "@/components/display/OverviewCards/overviewModel";

export type OrgOverviewCounts = {
  workspaces: number;
  status: StatusCounts;
  projects: number;
  compliant: number;
  nonCompliant: number;
};

export type RecentRun = {
  workspaceId: string;
  name: string;
  /** Null in the API for a workspace that never ran; rendered as no status. */
  status?: string;
  at?: string;
  projectName?: string;
};

export type OrgOverview = { counts: OrgOverviewCounts; recent: RecentRun[] };

const RECENT = 6;

const OrgOverview = graphql(`
  query OrgOverview($orgId: String!, $first: StringOrInt) {
    organization(ids: [$orgId]) {
      edges {
        node {
          all: workspace(first: "1", after: "0") {
            pageInfo {
              totalRecords
            }
          }
          completed: workspace(first: "1", after: "0", filter: "lastJobStatus=in=('completed','noChanges')") {
            pageInfo {
              totalRecords
            }
          }
          failed: workspace(first: "1", after: "0", filter: "lastJobStatus=='failed'") {
            pageInfo {
              totalRecords
            }
          }
          waiting: workspace(first: "1", after: "0", filter: "lastJobStatus=='waitingApproval'") {
            pageInfo {
              totalRecords
            }
          }
          running: workspace(
            first: "1"
            after: "0"
            filter: "lastJobStatus=in=('running','pending','approved','queue')"
          ) {
            pageInfo {
              totalRecords
            }
          }
          never: workspace(
            first: "1"
            after: "0"
            filter: "(lastJobStatus=='NeverExecuted',lastJobStatus=isnull=true)"
          ) {
            pageInfo {
              totalRecords
            }
          }
          compliant: workspace(first: "1", after: "0", filter: "policyComplianceStatus=='COMPLIANT'") {
            pageInfo {
              totalRecords
            }
          }
          nonCompliant: workspace(first: "1", after: "0", filter: "policyComplianceStatus=='NON_COMPLIANT'") {
            pageInfo {
              totalRecords
            }
          }
          projects: project(first: "1", after: "0") {
            pageInfo {
              totalRecords
            }
          }
          recent: workspace(first: $first, after: "0", sort: "-lastJobDate", filter: "lastJobStatus!='NeverExecuted'") {
            edges {
              node {
                id
                name
                lastJobStatus
                lastJobDate
                project {
                  edges {
                    node {
                      name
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

type Total = { pageInfo?: { totalRecords?: number | null } | null } | null | undefined;

const total = (connection: Total) => connection?.pageInfo?.totalRecords ?? 0;

/** The org-wide numbers and the last runs, in one request. What needs a person comes from the inbox service. */
export async function loadOrgOverview(orgId: string): Promise<OrgOverview> {
  const result = await apiGraphQL(() => auxiliaryGraphqlRequest(OrgOverview, { orgId, first: String(RECENT) }), {
    requireAuth: true,
  });
  if (result.isError) throw new Error(result.error?.message ?? "The request failed");
  const node = connectionNodes(result.data.organization)[0];
  return {
    counts: {
      workspaces: total(node?.all),
      status: {
        completed: total(node?.completed),
        failed: total(node?.failed),
        waiting: total(node?.waiting),
        running: total(node?.running),
        never: total(node?.never),
      },
      projects: total(node?.projects),
      compliant: total(node?.compliant),
      nonCompliant: total(node?.nonCompliant),
    },
    recent: connectionNodes(node?.recent).map((workspace) => ({
      workspaceId: workspace.id ?? "",
      name: workspace.name ?? "",
      status: workspace.lastJobStatus ?? undefined,
      at: workspace.lastJobDate ?? undefined,
      projectName: connectionNodes(workspace.project)[0]?.name ?? undefined,
    })),
  };
}

/** Share of the evaluated workspaces that comply, as a whole percentage. Null when none was evaluated. */
export function complianceRate(counts: OrgOverviewCounts): number | null {
  const evaluated = counts.compliant + counts.nonCompliant;
  return evaluated === 0 ? null : Math.round((counts.compliant / evaluated) * 100);
}
