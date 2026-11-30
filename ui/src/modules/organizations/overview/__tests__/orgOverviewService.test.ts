import { Kind, parse, visit } from "graphql";
import { complianceRate, loadOrgOverview } from "../orgOverviewService";
import { graphqlBody } from "@/testUtils/graphqlPost";

const mockGraphQL = jest.fn<Promise<unknown>, [body: unknown]>();
jest.mock("@/config/axiosConfig", () => ({
  __esModule: true,
  default: {},
  axiosGraphQLAuxiliary: { post: (_url: string, body: unknown) => mockGraphQL(body).then((data) => ({ data })) },
}));
jest.mock("@/config/authConfig", () => ({ mgr: { removeUser: jest.fn() } }));
jest.mock("@/config/authUser", () => ({ __esModule: true, default: () => ({ access_token: "token" }) }));

const post = mockGraphQL;
const sent = () => {
  const call = post.mock.calls[0];
  if (call === undefined) {
    throw new Error("Expected a GraphQL request");
  }
  return graphqlBody(call[0]);
};

/** Each aliased field of the query with its literal arguments, however the query text is laid out. */
const aliasedFields = (query: string) => {
  const fields = new Map<string, { name: string; args: Record<string, string> }>();
  visit(parse(query), {
    Field(field) {
      if (!field.alias) return;
      const args: Record<string, string> = {};
      (field.arguments ?? []).forEach((arg) => {
        if (arg.value.kind === Kind.STRING) args[arg.name.value] = arg.value.value;
      });
      fields.set(field.alias.value, { name: field.name.value, args });
    },
  });
  return fields;
};

describe("loadOrgOverview", () => {
  beforeEach(() => jest.resetAllMocks());

  it("reads the totals and the last runs, asking for a few of them", async () => {
    post.mockResolvedValue({
      data: {
        organization: {
          edges: [
            {
              node: {
                all: { pageInfo: { totalRecords: 29 } },
                completed: { pageInfo: { totalRecords: 16 } },
                failed: { pageInfo: { totalRecords: 4 } },
                waiting: { pageInfo: { totalRecords: 1 } },
                running: { pageInfo: { totalRecords: 2 } },
                never: { pageInfo: { totalRecords: 6 } },
                compliant: { pageInfo: { totalRecords: 20 } },
                nonCompliant: { pageInfo: { totalRecords: 4 } },
                projects: { pageInfo: { totalRecords: 6 } },
                recent: {
                  edges: [
                    {
                      node: {
                        id: "w1",
                        name: "svc-02",
                        lastJobStatus: "failed",
                        lastJobDate: "2026-11-14T10:00:00Z",
                        project: { edges: [{ node: { name: "Payments" } }] },
                      },
                    },
                  ],
                },
              },
            },
          ],
        },
      },
    });

    const overview = await loadOrgOverview("org-1");

    expect(sent().variables).toEqual({ orgId: "org-1", first: "6" });
    expect(overview.counts).toEqual({
      workspaces: 29,
      status: { completed: 16, failed: 4, waiting: 1, running: 2, never: 6 },
      projects: 6,
      compliant: 20,
      nonCompliant: 4,
    });
    expect(overview.recent).toEqual([
      { workspaceId: "w1", name: "svc-02", status: "failed", at: "2026-11-14T10:00:00Z", projectName: "Payments" },
    ]);
  });

  it("counts the same statuses as the project health bars, and asks for one row per count", async () => {
    post.mockResolvedValue({ data: { organization: { edges: [{ node: {} }] } } });

    await loadOrgOverview("org-1");

    const { query } = sent();
    // noChanges is a completed run, and a workspace with no status has never run.
    expect(query).toContain("lastJobStatus=in=('completed','noChanges')");
    expect(query).toContain("lastJobStatus=in=('running','pending','approved','queue')");
    expect(query).toContain("(lastJobStatus=='NeverExecuted',lastJobStatus=isnull=true)");
    // Without first, each alias asks for a whole page of rows to read one total.
    const aliases = [
      "all",
      "completed",
      "failed",
      "waiting",
      "running",
      "never",
      "compliant",
      "nonCompliant",
      "projects",
    ];
    const fields = aliasedFields(query);
    aliases.forEach((alias) => {
      expect(fields.get(alias)?.name).toMatch(/^(workspace|project)$/);
      expect(fields.get(alias)?.args).toMatchObject({ first: "1", after: "0" });
    });
  });

  it("leaves out the status, date and project a run does not have, which the status tag shows as none", async () => {
    post.mockResolvedValue({
      data: {
        organization: {
          edges: [
            {
              node: {
                recent: {
                  edges: [
                    { node: { id: "w1", name: "svc-02", lastJobStatus: null, lastJobDate: null, project: null } },
                  ],
                },
              },
            },
          ],
        },
      },
    });

    const overview = await loadOrgOverview("org-1");

    expect(overview.recent).toEqual([{ workspaceId: "w1", name: "svc-02" }]);
  });

  it("fails when the request fails, so the page can say so", async () => {
    post.mockResolvedValue({ errors: [{ message: "boom" }] });

    await expect(loadOrgOverview("org-1")).rejects.toThrow(/^boom$/);
  });

  it("fails rather than reading partial data next to errors", async () => {
    post.mockResolvedValue({
      data: { organization: { edges: [{ node: { all: { pageInfo: { totalRecords: 3 } } } }] } },
      errors: [{ message: "boom" }],
    });

    await expect(loadOrgOverview("org-1")).rejects.toThrow(/^boom$/);
  });
});

describe("complianceRate", () => {
  const status = { completed: 0, failed: 0, waiting: 0, running: 0, never: 0 };

  it("is the share of evaluated workspaces that comply", () => {
    expect(complianceRate({ workspaces: 29, status, projects: 6, compliant: 20, nonCompliant: 4 })).toBe(83);
  });

  it("is null when nothing was evaluated, instead of 0%", () => {
    expect(complianceRate({ workspaces: 3, status, projects: 1, compliant: 0, nonCompliant: 0 })).toBeNull();
  });
});
