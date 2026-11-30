import { Delivery, DeliveryJob, JOB_READ_CAP, summarizeDelivery } from "./deliveryStats";
import axiosInstance from "@/config/axiosConfig";
import { graphql } from "@/domain/generated/graphql";
import type { ProjectSummaryFieldsFragment } from "@/domain/generated/graphql/graphql";
import { apiGraphQL } from "@/modules/api/apiWrapper";
import { auxiliaryGraphqlRequest, connectionNodes } from "@/modules/api/graphqlRequest";
import { ApiResponse } from "@/modules/api/types";
import { isRecord, isStringArray } from "@/modules/utils/typeGuards";
import containsFilter from "@/modules/workspaces/utils/containsFilter";
import quoteRsql from "@/modules/workspaces/utils/quoteRsql";

// Computed by the API (project_summary) from the project's non-deleted workspaces.
export type ProjectSummaryModel = {
  id: string;
  name: string;
  description?: string;
  /** The team that owns the project, when it has one. */
  ownerTeam?: string | null;
  workspaceCount: number;
  completedCount: number;
  failedCount: number;
  runningCount: number;
  queuedCount: number;
  waitingApprovalCount: number;
  neverRunCount: number;
  nonCompliantCount: number;
  hardViolationCount: number;
  softViolationCount: number;
  compliantCount: number;
  exemptedCount: number;
  lockedCount: number;
  attentionCount: number;
  // Workspaces driven from the CLI or API (no repository), and the ones that run from a repository.
  cliDrivenCount: number;
  vcsDrivenCount: number;
  // CLI workspaces on local execution that never ran in Terrakube (included in neverRunCount): they have no run status.
  noRunStatusCount: number;
  lastRunAt?: string;
  // Jobs still waiting to run, and when the oldest of them entered the queue.
  queuedJobCount: number;
  queuedSince?: string;
  teamCount: number;
};

export type ProjectSummaryQuery = {
  filter?: string;
  search?: string;
  attentionOnly?: boolean;
  // One of the filter chips, and the caller's groups for "My projects".
  chip?: "all" | "attention" | "mine" | "empty" | "stale";
  groups?: string[];
  sort: string;
  page: number;
  pageSize: number;
};

export type ProjectSummaryPage = {
  items: ProjectSummaryModel[];
  totalRecords: number;
};

export const STALE_DAYS = 90;

// The filter behind each chip. "My projects" with no groups matches nothing rather than everything.
export function chipFilter(chip: ProjectSummaryQuery["chip"], groups: string[] = []): string | undefined {
  switch (chip) {
    case "attention":
      return "attentionCount=gt=0";
    case "mine":
      return groups.length ? `projectAccess.name=in=(${groups.map(quoteRsql).join(",")})` : "workspaceCount<0";
    case "empty":
      return "workspaceCount==0";
    case "stale":
      return `lastRunAt=lt=${new Date(Date.now() - STALE_DAYS * 24 * 60 * 60 * 1000).toISOString()}`;
    default:
      return undefined;
  }
}

export function buildProjectSummaryFilter(
  query: Pick<ProjectSummaryQuery, "search" | "attentionOnly" | "chip" | "groups">
): string {
  const parts: string[] = [];
  const search = query.search?.trim();
  if (search) {
    const value = containsFilter(search);
    if (value) parts.push(`(name=ini=${value},description=ini=${value})`);
  }
  if (query.attentionOnly) parts.push("attentionCount=gt=0");
  const chip = chipFilter(query.chip, query.groups);
  if (chip) parts.push(chip);
  return parts.join(";");
}

// The databases disagree on where a null sorts, so a project that never ran would lead the list on one and trail it on
// another. Sorting by hasRun first puts those projects last, whichever way the last run is ordered.
export function withNeverRunLast(sort: string): string {
  return sort
    .split(",")
    .flatMap((term) => (term.slice(1) === "lastRunAt" ? ["-hasRun", term] : [term]))
    .join(",");
}

graphql(`
  fragment ProjectSummaryFields on Project_summary {
    id
    name
    description
    ownerTeam
    workspaceCount
    completedCount
    failedCount
    runningCount
    queuedCount
    waitingApprovalCount
    neverRunCount
    nonCompliantCount
    hardViolationCount
    softViolationCount
    compliantCount
    exemptedCount
    lockedCount
    attentionCount
    cliDrivenCount
    vcsDrivenCount
    noRunStatusCount
    lastRunAt
    queuedJobCount
    queuedSince
    teamCount
  }
`);

// Elide rejects a null filter variable, so an unfiltered page is a document without the argument.
const ProjectSummaries = graphql(`
  query ProjectSummaries($orgId: String!, $first: StringOrInt, $after: StringOrInt, $sort: String) {
    organization(ids: [$orgId]) {
      edges {
        node {
          projectSummary(first: $first, after: $after, sort: $sort) {
            edges {
              node {
                ...ProjectSummaryFields
              }
            }
            pageInfo {
              totalRecords
            }
          }
        }
      }
    }
  }
`);

const FilteredProjectSummaries = graphql(`
  query FilteredProjectSummaries(
    $orgId: String!
    $first: StringOrInt
    $after: StringOrInt
    $sort: String
    $filter: String
  ) {
    organization(ids: [$orgId]) {
      edges {
        node {
          projectSummary(first: $first, after: $after, sort: $sort, filter: $filter) {
            edges {
              node {
                ...ProjectSummaryFields
              }
            }
            pageInfo {
              totalRecords
            }
          }
        }
      }
    }
  }
`);

// The filters travel as variables: the groups are names the identity provider chose, and quoting them inside the
// query text would mean escaping twice.
const ProjectIndexCounts = graphql(`
  query ProjectIndexCounts($orgId: String!, $attention: String, $empty: String, $stale: String) {
    organization(ids: [$orgId]) {
      edges {
        node {
          all: projectSummary(first: "1", after: "0") {
            pageInfo {
              totalRecords
            }
          }
          attention: projectSummary(first: "1", after: "0", filter: $attention) {
            pageInfo {
              totalRecords
            }
          }
          empty: projectSummary(first: "1", after: "0", filter: $empty) {
            pageInfo {
              totalRecords
            }
          }
          stale: projectSummary(first: "1", after: "0", filter: $stale) {
            pageInfo {
              totalRecords
            }
          }
        }
      }
    }
  }
`);

// "My projects" is only counted for a person in a team: with no groups its filter would match nothing anyway.
const ProjectIndexCountsWithMine = graphql(`
  query ProjectIndexCountsWithMine($orgId: String!, $attention: String, $mine: String, $empty: String, $stale: String) {
    organization(ids: [$orgId]) {
      edges {
        node {
          all: projectSummary(first: "1", after: "0") {
            pageInfo {
              totalRecords
            }
          }
          attention: projectSummary(first: "1", after: "0", filter: $attention) {
            pageInfo {
              totalRecords
            }
          }
          mine: projectSummary(first: "1", after: "0", filter: $mine) {
            pageInfo {
              totalRecords
            }
          }
          empty: projectSummary(first: "1", after: "0", filter: $empty) {
            pageInfo {
              totalRecords
            }
          }
          stale: projectSummary(first: "1", after: "0", filter: $stale) {
            pageInfo {
              totalRecords
            }
          }
        }
      }
    }
  }
`);

const UnassignedSummary = graphql(`
  query UnassignedSummary($orgId: String!) {
    organization(ids: [$orgId]) {
      edges {
        node {
          total: workspace(first: "1", after: "0", filter: "project=isnull=true") {
            pageInfo {
              totalRecords
            }
          }
          completed: workspace(
            first: "1"
            after: "0"
            filter: "project=isnull=true;lastJobStatus=in=('completed','noChanges')"
          ) {
            pageInfo {
              totalRecords
            }
          }
          failed: workspace(first: "1", after: "0", filter: "project=isnull=true;lastJobStatus=='failed'") {
            pageInfo {
              totalRecords
            }
          }
          running: workspace(first: "1", after: "0", filter: "project=isnull=true;lastJobStatus=='running'") {
            pageInfo {
              totalRecords
            }
          }
          queued: workspace(
            first: "1"
            after: "0"
            filter: "project=isnull=true;lastJobStatus=in=('pending','approved','queue')"
          ) {
            pageInfo {
              totalRecords
            }
          }
          waiting: workspace(first: "1", after: "0", filter: "project=isnull=true;lastJobStatus=='waitingApproval'") {
            pageInfo {
              totalRecords
            }
          }
          never: workspace(
            first: "1"
            after: "0"
            filter: "project=isnull=true;(lastJobStatus=='NeverExecuted',lastJobStatus=isnull=true)"
          ) {
            pageInfo {
              totalRecords
            }
          }
          nonCompliant: workspace(
            first: "1"
            after: "0"
            filter: "project=isnull=true;policyComplianceStatus=='NON_COMPLIANT'"
          ) {
            pageInfo {
              totalRecords
            }
          }
          compliant: workspace(
            first: "1"
            after: "0"
            filter: "project=isnull=true;policyComplianceStatus=='COMPLIANT'"
          ) {
            pageInfo {
              totalRecords
            }
          }
          locked: workspace(first: "1", after: "0", filter: "project=isnull=true;locked==true") {
            pageInfo {
              totalRecords
            }
          }
          attention: workspace(
            first: "1"
            after: "0"
            filter: "project=isnull=true;(lastJobStatus=in=('failed','waitingApproval'),policyComplianceStatus=='NON_COMPLIANT')"
          ) {
            pageInfo {
              totalRecords
            }
          }
          cli: workspace(
            first: "1"
            after: "0"
            filter: "project=isnull=true;branch=='remote-content';vcs=isnull=true;ssh=isnull=true"
          ) {
            pageInfo {
              totalRecords
            }
          }
          noStatus: workspace(
            first: "1"
            after: "0"
            filter: "project=isnull=true;branch=='remote-content';vcs=isnull=true;ssh=isnull=true;executionMode==local;lastJobStatus=='NeverExecuted'"
          ) {
            pageInfo {
              totalRecords
            }
          }
          latest: workspace(
            first: "1"
            after: "0"
            sort: "-lastJobDate"
            filter: "project=isnull=true;lastJobDate=isnull=false"
          ) {
            edges {
              node {
                lastJobDate
              }
            }
          }
        }
      }
    }
  }
`);

const ProjectDelivery = graphql(`
  query ProjectDelivery($orgId: String!, $filter: String) {
    organization(ids: [$orgId]) {
      edges {
        node {
          job(sort: "-createdDate", filter: $filter) {
            edges {
              node {
                status
                createdDate
                updatedDate
                approvedAt
              }
            }
          }
        }
      }
    }
  }
`);

const ProjectWorkspaceBriefs = graphql(`
  query ProjectWorkspaceBriefs($orgId: String!, $first: StringOrInt, $filter: String) {
    organization(ids: [$orgId]) {
      edges {
        node {
          workspace(first: $first, after: "0", sort: "-lastJobDate", filter: $filter) {
            edges {
              node {
                id
                name
                lastJobStatus
                lastJobDate
                policyComplianceStatus
              }
            }
          }
        }
      }
    }
  }
`);

const toProjectSummary = (node: ProjectSummaryFieldsFragment): ProjectSummaryModel => ({
  id: node.id ?? "",
  name: node.name ?? "",
  description: node.description ?? undefined,
  ownerTeam: node.ownerTeam,
  workspaceCount: node.workspaceCount ?? 0,
  completedCount: node.completedCount ?? 0,
  failedCount: node.failedCount ?? 0,
  runningCount: node.runningCount ?? 0,
  queuedCount: node.queuedCount ?? 0,
  waitingApprovalCount: node.waitingApprovalCount ?? 0,
  neverRunCount: node.neverRunCount ?? 0,
  nonCompliantCount: node.nonCompliantCount ?? 0,
  hardViolationCount: node.hardViolationCount ?? 0,
  softViolationCount: node.softViolationCount ?? 0,
  compliantCount: node.compliantCount ?? 0,
  exemptedCount: node.exemptedCount ?? 0,
  lockedCount: node.lockedCount ?? 0,
  attentionCount: node.attentionCount ?? 0,
  cliDrivenCount: node.cliDrivenCount ?? 0,
  vcsDrivenCount: node.vcsDrivenCount ?? 0,
  noRunStatusCount: node.noRunStatusCount ?? 0,
  lastRunAt: node.lastRunAt ?? undefined,
  queuedJobCount: node.queuedJobCount ?? 0,
  queuedSince: node.queuedSince ?? undefined,
  teamCount: node.teamCount ?? 0,
});

/** The total of a counting page, which only asks for its page info. */
const totalOf = (page?: { pageInfo?: { totalRecords?: number | null } | null } | null): number =>
  page?.pageInfo?.totalRecords ?? 0;

// Server-side paged and sorted list. Always sends "after" because Elide rejects "first" without it.
export async function listProjectSummaries(
  organizationId: string,
  query: ProjectSummaryQuery
): Promise<ApiResponse<ProjectSummaryPage>> {
  const filter = query.filter ?? buildProjectSummaryFilter(query);
  const variables = {
    orgId: organizationId,
    first: String(query.pageSize),
    after: String((query.page - 1) * query.pageSize),
    sort: withNeverRunLast(query.sort),
  };
  return apiGraphQL(
    async () => {
      const data = filter
        ? await auxiliaryGraphqlRequest(FilteredProjectSummaries, { ...variables, filter })
        : await auxiliaryGraphqlRequest(ProjectSummaries, variables);
      const connection = connectionNodes(data.organization)[0]?.projectSummary;
      const items = connectionNodes(connection).map(toProjectSummary);
      return { items, totalRecords: connection?.pageInfo?.totalRecords ?? items.length };
    },
    { requireAuth: true }
  );
}

export async function getProjectSummary(
  organizationId: string,
  projectId: string
): Promise<ApiResponse<ProjectSummaryModel | null>> {
  const result = await listProjectSummaries(organizationId, {
    filter: `id==${quoteRsql(projectId)}`,
    sort: "+name",
    page: 1,
    pageSize: 1,
  });
  if (result.isError) {
    return { isError: true, responseCode: result.responseCode, error: result.error };
  }
  return { isError: false, responseCode: result.responseCode, data: result.data.items[0] ?? null };
}

export type ProjectIndexCounts = { all: number; attention: number; mine: number; empty: number; stale: number };

// The numbers on the filter chips, in one request: each is the total of a differently filtered, one-row page.
export async function getProjectIndexCounts(
  organizationId: string,
  groups: string[]
): Promise<ApiResponse<ProjectIndexCounts>> {
  const variables = {
    orgId: organizationId,
    attention: chipFilter("attention"),
    empty: chipFilter("empty"),
    stale: chipFilter("stale"),
  };
  return apiGraphQL(
    async () => {
      if (groups.length === 0) {
        const data = await auxiliaryGraphqlRequest(ProjectIndexCounts, variables);
        const node = connectionNodes(data.organization)[0];
        return {
          all: totalOf(node?.all),
          attention: totalOf(node?.attention),
          mine: 0,
          empty: totalOf(node?.empty),
          stale: totalOf(node?.stale),
        };
      }
      const data = await auxiliaryGraphqlRequest(ProjectIndexCountsWithMine, {
        ...variables,
        mine: chipFilter("mine", groups),
      });
      const node = connectionNodes(data.organization)[0];
      return {
        all: totalOf(node?.all),
        attention: totalOf(node?.attention),
        mine: totalOf(node?.mine),
        empty: totalOf(node?.empty),
        stale: totalOf(node?.stale),
      };
    },
    { requireAuth: true }
  );
}

const UNASSIGNED: ProjectSummaryModel = {
  id: "unassigned",
  name: "Unassigned",
  description: "Workspaces with no project",
  workspaceCount: 0,
  completedCount: 0,
  failedCount: 0,
  runningCount: 0,
  queuedCount: 0,
  waitingApprovalCount: 0,
  neverRunCount: 0,
  nonCompliantCount: 0,
  hardViolationCount: 0,
  softViolationCount: 0,
  compliantCount: 0,
  exemptedCount: 0,
  queuedJobCount: 0,
  lockedCount: 0,
  attentionCount: 0,
  cliDrivenCount: 0,
  vcsDrivenCount: 0,
  noRunStatusCount: 0,
  teamCount: 0,
};

// The workspaces that are in no project, rolled up like a project so the index can show them as one entry.
export async function getUnassignedSummary(organizationId: string): Promise<ApiResponse<ProjectSummaryModel>> {
  return apiGraphQL(
    async () => {
      const data = await auxiliaryGraphqlRequest(UnassignedSummary, { orgId: organizationId });
      const node = connectionNodes(data.organization)[0];
      return {
        ...UNASSIGNED,
        workspaceCount: totalOf(node?.total),
        completedCount: totalOf(node?.completed),
        failedCount: totalOf(node?.failed),
        runningCount: totalOf(node?.running),
        queuedCount: totalOf(node?.queued),
        waitingApprovalCount: totalOf(node?.waiting),
        neverRunCount: totalOf(node?.never),
        nonCompliantCount: totalOf(node?.nonCompliant),
        compliantCount: totalOf(node?.compliant),
        lockedCount: totalOf(node?.locked),
        attentionCount: totalOf(node?.attention),
        cliDrivenCount: totalOf(node?.cli),
        vcsDrivenCount: totalOf(node?.total) - totalOf(node?.cli),
        noRunStatusCount: totalOf(node?.noStatus),
        lastRunAt: connectionNodes(node?.latest)[0]?.lastJobDate ?? undefined,
      };
    },
    { requireAuth: true }
  );
}

// The runs a project's workspaces started in the last days, for the delivery numbers. Job's read permission is
// evaluated in memory, so Elide rejects first/after ("Cannot paginate job"): the window and its default cap bound it.
export async function getDelivery(
  organizationId: string,
  projectId: string,
  days = 30
): Promise<ApiResponse<Delivery>> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  return apiGraphQL(
    async () => {
      const data = await auxiliaryGraphqlRequest(ProjectDelivery, {
        orgId: organizationId,
        filter: `workspace.project.id==${quoteRsql(projectId)};createdDate=ge=${since}`,
      });
      const jobs = connectionNodes(connectionNodes(data.organization)[0]?.job).map((job): DeliveryJob => ({
        ...job,
        status: job.status ?? "",
      }));
      // Job cannot be paged, so a read that came back with the cap's worth of rows may have been cut short.
      return summarizeDelivery(jobs, jobs.length, JOB_READ_CAP);
    },
    { requireAuth: true }
  );
}

export async function getCurrentGroups(): Promise<string[]> {
  const url = `${new URL(window._env_.REACT_APP_TERRAKUBE_API_URL).origin}/access-token/v1/teams/current-teams`;
  const response = await axiosInstance.get<unknown>(url);
  const body = response.data;
  return isRecord(body) && isStringArray(body.groups) ? body.groups : [];
}

export type ProjectWorkspaceBrief = {
  id: string;
  name: string;
  /** Unset for a workspace whose last run status the API does not know. */
  lastJobStatus?: string;
  lastJobDate?: string;
  policyComplianceStatus?: string;
};

export type AttentionWorkspace = ProjectWorkspaceBrief;

// The first few workspaces of a project matching an extra filter, newest run first.
async function listProjectWorkspaceBriefs(
  organizationId: string,
  projectId: string,
  extraFilter: string | null,
  limit = 5
): Promise<ApiResponse<ProjectWorkspaceBrief[]>> {
  return apiGraphQL(
    async () => {
      const data = await auxiliaryGraphqlRequest(ProjectWorkspaceBriefs, {
        orgId: organizationId,
        first: String(limit),
        filter: `project.id==${quoteRsql(projectId)}${extraFilter ? `;${extraFilter}` : ""}`,
      });
      return connectionNodes(connectionNodes(data.organization)[0]?.workspace).map((node) => ({
        id: node.id ?? "",
        name: node.name ?? "",
        lastJobStatus: node.lastJobStatus ?? undefined,
        lastJobDate: node.lastJobDate ?? undefined,
        policyComplianceStatus: node.policyComplianceStatus ?? undefined,
      }));
    },
    { requireAuth: true }
  );
}

// Failed, waiting for approval or breaking policy.
export function listAttentionWorkspaces(organizationId: string, projectId: string, limit = 5) {
  return listProjectWorkspaceBriefs(
    organizationId,
    projectId,
    "(lastJobStatus=in=('failed','waitingApproval'),policyComplianceStatus=='NON_COMPLIANT')",
    limit
  );
}

// Workspaces that have run, most recent first.
export function listRecentWorkspaces(organizationId: string, projectId: string, limit = 5) {
  return listProjectWorkspaceBriefs(organizationId, projectId, "lastJobStatus!='NeverExecuted'", limit);
}
