import axiosInstance from "@/config/axiosConfig";
import {
  buildProjectSummaryFilter,
  getCurrentGroups,
  getDelivery,
  getProjectIndexCounts,
  getProjectSummary,
  getUnassignedSummary,
  listAttentionWorkspaces,
  listProjectSummaries,
  listRecentWorkspaces,
} from "../projectSummaryService";
import { successData } from "@/testUtils/apiResponse";
import { graphqlBody } from "@/testUtils/graphqlPost";

const mockGraphQL = jest.fn<Promise<unknown>, [body: unknown]>();
jest.mock("@/config/axiosConfig", () => ({
  __esModule: true,
  default: { get: jest.fn() },
  axiosGraphQLAuxiliary: { post: (_url: string, body: unknown) => mockGraphQL(body).then((data) => ({ data })) },
}));
jest.mock("@/config/authConfig", () => ({ mgr: { removeUser: jest.fn() } }));
jest.mock("@/config/authUser", () => ({ __esModule: true, default: () => ({ access_token: "token" }) }));

const get = jest.mocked(axiosInstance.get);

const sent = () => {
  const call = mockGraphQL.mock.lastCall;
  if (call === undefined) {
    throw new Error("Expected a GraphQL request");
  }
  return graphqlBody(call[0]);
};

const inOrganization = (node: unknown) => ({ data: { organization: { edges: [{ node }] } } });

const EMPTY = { data: { organization: { edges: [] } } };

const summaryNode = {
  id: "p-1",
  name: "Payments",
  description: null,
  ownerTeam: null,
  workspaceCount: 4,
  completedCount: 1,
  failedCount: 1,
  runningCount: 0,
  queuedCount: 0,
  waitingApprovalCount: 1,
  neverRunCount: 1,
  nonCompliantCount: 0,
  hardViolationCount: 0,
  softViolationCount: 0,
  compliantCount: 4,
  exemptedCount: 0,
  lockedCount: 0,
  attentionCount: 2,
  cliDrivenCount: 1,
  vcsDrivenCount: 3,
  noRunStatusCount: 0,
  lastRunAt: null,
  queuedJobCount: 0,
  queuedSince: null,
  teamCount: 2,
};

describe("getProjectIndexCounts", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockGraphQL.mockResolvedValue(
      inOrganization({
        all: { pageInfo: { totalRecords: 60 } },
        attention: { pageInfo: { totalRecords: 55 } },
        mine: { pageInfo: { totalRecords: 3 } },
        empty: { pageInfo: { totalRecords: 1 } },
        stale: { pageInfo: { totalRecords: 0 } },
      })
    );
  });

  it("reads every chip count in one request", async () => {
    const result = await getProjectIndexCounts("org-1", ["payments-devs"]);

    expect(mockGraphQL).toHaveBeenCalledTimes(1);
    expect(successData(result)).toEqual({ all: 60, attention: 55, mine: 3, empty: 1, stale: 0 });
  });

  it("sends the filters as variables, so a group name can never change the query text", async () => {
    await getProjectIndexCounts("org-1", ['evil" ) { id } #', "payments-devs"]);

    const { query, variables } = sent();
    expect(query).not.toContain("evil");
    expect(query).toContain("filter: $mine");
    expect(variables.mine).toBe('projectAccess.name=in=("evil\\" ) { id } #","payments-devs")');
    expect(variables.attention).toBe("attentionCount=gt=0");
    expect(variables.orgId).toBe("org-1");
  });

  it("leaves out the My projects count for a person in no team", async () => {
    await getProjectIndexCounts("org-1", []);

    const { query, variables } = sent();
    expect(query).not.toContain("mine:");
    expect(variables).not.toHaveProperty("mine");
  });
});

describe("buildProjectSummaryFilter", () => {
  it("quotes the search so characters that would change the meaning of the filter are just text", () => {
    expect(buildProjectSummaryFilter({ search: 'pay*"ments;(x)' })).toBe(
      '(name=ini="*pay \\"ments;(x)*",description=ini="*pay \\"ments;(x)*")'
    );
  });
});

describe("listProjectSummaries", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockGraphQL.mockResolvedValue(EMPTY);
  });

  it("sorts by hasRun first when the list is sorted by the last run, so a project that never ran is last", async () => {
    await listProjectSummaries("org-1", { sort: "-lastRunAt,+name", page: 1, pageSize: 24 });
    expect(sent().variables.sort).toBe("-hasRun,-lastRunAt,+name");

    await listProjectSummaries("org-1", { sort: "+lastRunAt,+name", page: 1, pageSize: 24 });
    expect(sent().variables.sort).toBe("-hasRun,+lastRunAt,+name");
  });

  it("leaves any other sort as it is", async () => {
    await listProjectSummaries("org-1", { sort: "-attentionCount,+name", page: 1, pageSize: 24 });

    expect(sent().variables.sort).toBe("-attentionCount,+name");
  });

  it("sends first and after as strings, because Elide declares them as StringOrInt, which only accepts string values", async () => {
    await listProjectSummaries("org-1", { sort: "+name", page: 3, pageSize: 24 });

    expect(sent().variables.first).toBe("24");
    expect(sent().variables.after).toBe("48");
    expect(sent().query).toContain("$first: StringOrInt");
  });

  it("leaves the filter out entirely when there is none, because Elide rejects a null filter", async () => {
    await listProjectSummaries("org-1", { sort: "+name", page: 1, pageSize: 24 });

    expect(sent().variables).not.toHaveProperty("filter");
    expect(sent().query).not.toContain("$filter");
  });

  it("quotes a project name that contains a quote, so the search stays one value", async () => {
    await listProjectSummaries("org-1", { search: `O'Reilly "ops"`, sort: "+name", page: 1, pageSize: 24 });

    expect(sent().query).not.toContain("Reilly");
    expect(sent().variables.filter).toBe(`(name=ini="*O'Reilly \\"ops\\"*",description=ini="*O'Reilly \\"ops\\"*")`);
  });

  it("reads each summary with a missing description and run times left out, and the total from the page", async () => {
    mockGraphQL.mockResolvedValue(
      inOrganization({ projectSummary: { edges: [{ node: summaryNode }], pageInfo: { totalRecords: 31 } } })
    );

    const result = await listProjectSummaries("org-1", { sort: "+name", page: 1, pageSize: 24 });

    expect(successData(result)).toEqual({
      items: [{ ...summaryNode, description: undefined, lastRunAt: undefined, queuedSince: undefined }],
      totalRecords: 31,
    });
  });

  it("counts the rows it got when the page has no total", async () => {
    mockGraphQL.mockResolvedValue(inOrganization({ projectSummary: { edges: [{ node: summaryNode }] } }));

    const result = await listProjectSummaries("org-1", { sort: "+name", page: 1, pageSize: 24 });

    expect(successData(result).totalRecords).toBe(1);
  });
});

describe("getProjectSummary", () => {
  beforeEach(() => jest.resetAllMocks());

  it("filters on the quoted project id and answers null when the project is not visible", async () => {
    mockGraphQL.mockResolvedValue(EMPTY);

    const result = await getProjectSummary("org-1", 'p"1');

    expect(sent().variables.filter).toBe('id=="p\\"1"');
    expect(successData(result)).toBeNull();
  });
});

describe("getUnassignedSummary", () => {
  beforeEach(() => jest.resetAllMocks());

  it("rolls the workspaces in no project up into a summary, VCS-driven being the rest of the CLI ones", async () => {
    mockGraphQL.mockResolvedValue(
      inOrganization({
        total: { pageInfo: { totalRecords: 9 } },
        failed: { pageInfo: { totalRecords: 2 } },
        cli: { pageInfo: { totalRecords: 3 } },
        latest: { edges: [] },
      })
    );

    const result = await getUnassignedSummary("org-1");

    expect(sent().variables).toEqual({ orgId: "org-1" });
    expect(successData(result)).toMatchObject({
      id: "unassigned",
      name: "Unassigned",
      workspaceCount: 9,
      failedCount: 2,
      cliDrivenCount: 3,
      vcsDrivenCount: 6,
      completedCount: 0,
    });
    expect(successData(result).lastRunAt).toBeUndefined();
  });
});

describe("listAttentionWorkspaces and listRecentWorkspaces", () => {
  beforeEach(() => jest.resetAllMocks());

  it("read the newest workspaces of the project matching their filter, with missing dates left out", async () => {
    mockGraphQL.mockResolvedValue(
      inOrganization({
        workspace: {
          edges: [
            {
              node: {
                id: "w1",
                name: "api",
                lastJobStatus: "failed",
                lastJobDate: null,
                policyComplianceStatus: null,
              },
            },
          ],
        },
      })
    );

    const attention = await listAttentionWorkspaces("org-1", "p1", 3);

    expect(sent().variables).toEqual({
      orgId: "org-1",
      first: "3",
      filter: `project.id=="p1";(lastJobStatus=in=('failed','waitingApproval'),policyComplianceStatus=='NON_COMPLIANT')`,
    });
    expect(successData(attention)).toEqual([
      { id: "w1", name: "api", lastJobStatus: "failed", lastJobDate: undefined, policyComplianceStatus: undefined },
    ]);

    await listRecentWorkspaces("org-1", "p1");

    expect(sent().variables.filter).toBe(`project.id=="p1";lastJobStatus!='NeverExecuted'`);
    expect(sent().variables.first).toBe("5");
  });
});

describe("getCurrentGroups", () => {
  beforeEach(() => jest.resetAllMocks());

  it("reads the caller's groups, and none when the answer has none", async () => {
    get.mockResolvedValueOnce({ data: { groups: ["payments-devs"] } });
    expect(await getCurrentGroups()).toEqual(["payments-devs"]);

    get.mockResolvedValueOnce({ data: {} });
    expect(await getCurrentGroups()).toEqual([]);
  });
});

const reads: [string, () => Promise<unknown>][] = [
  ["listProjectSummaries", () => listProjectSummaries("org-1", { sort: "+name", page: 1, pageSize: 24 })],
  ["getProjectSummary", () => getProjectSummary("org-1", "p1")],
  ["getProjectIndexCounts", () => getProjectIndexCounts("org-1", ["payments-devs"])],
  ["getUnassignedSummary", () => getUnassignedSummary("org-1")],
  ["getDelivery", () => getDelivery("org-1", "p1")],
  ["listAttentionWorkspaces", () => listAttentionWorkspaces("org-1", "p1")],
  ["listRecentWorkspaces", () => listRecentWorkspaces("org-1", "p1")],
];

const FAILED = { isError: true, responseCode: 200, error: { status: "GraphQL request failed", message: "boom" } };

describe("GraphQL failures", () => {
  beforeEach(() => jest.resetAllMocks());

  it.each(reads)("%s returns the old error shape when the GraphQL request fails", async (_name, read) => {
    mockGraphQL.mockResolvedValue({ errors: [{ message: "boom" }] });

    expect(await read()).toEqual(FAILED);
  });

  it.each(reads)("%s fails rather than reading partial data next to errors", async (_name, read) => {
    mockGraphQL.mockResolvedValue({ ...EMPTY, errors: [{ message: "boom" }] });

    expect(await read()).toEqual(FAILED);
  });
});
