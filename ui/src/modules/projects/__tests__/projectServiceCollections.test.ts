import projectService from "../projectService";
import { successData } from "@/testUtils/apiResponse";
import { graphqlBody } from "@/testUtils/graphqlPost";

const mockGraphQL = jest.fn<Promise<unknown>, [body: unknown]>();
jest.mock("@/config/axiosConfig", () => ({
  __esModule: true,
  default: {},
  axiosGraphQLAuxiliary: { post: (_url: string, body: unknown) => mockGraphQL(body).then((data) => ({ data })) },
}));
jest.mock("@/config/authConfig", () => ({ mgr: { removeUser: jest.fn() } }));
jest.mock("@/config/authUser", () => ({ __esModule: true, default: () => ({ access_token: "token" }) }));

const sent = () => {
  const call = mockGraphQL.mock.lastCall;
  if (call === undefined) {
    throw new Error("Expected a GraphQL request");
  }
  return graphqlBody(call[0]);
};

const inOrganization = (node: unknown) => ({ data: { organization: { edges: [{ node }] } } });

const edges = (...nodes: unknown[]) => ({ edges: nodes.map((node) => ({ node })) });

describe("listCollectionsForProject", () => {
  beforeEach(() => jest.clearAllMocks());

  it("quotes the project id in the filter and reads the variable count from the total", async () => {
    mockGraphQL.mockResolvedValue(
      inOrganization({
        collection: edges(
          {
            id: "c1",
            name: "Shared",
            priority: 3,
            item: { pageInfo: { totalRecords: 7 } },
            reference: edges({ id: "r1" }),
          },
          { id: "c2", name: "Other", description: "d", priority: null, item: null, reference: edges() }
        ),
      })
    );

    const result = await projectService.listCollectionsForProject("org", 'p"1');

    expect(sent().variables.filter).toBe(`scope=='PROJECT';project.id=="p\\"1"`);
    expect(sent().query).toContain('item(first: "1", after: "0")');
    expect(successData(result)).toEqual([
      { id: "c1", name: "Shared", description: undefined, priority: 3, variableCount: 7, referenceId: "r1" },
      { id: "c2", name: "Other", description: "d", priority: 0, variableCount: 0, referenceId: undefined },
    ]);
  });
});

describe("listProjectPolicySets", () => {
  beforeEach(() => jest.clearAllMocks());

  it("lists the global policy sets and the ones attached to this project, and no others", async () => {
    mockGraphQL.mockResolvedValue(
      inOrganization({
        policySet: edges(
          {
            id: "s1",
            name: "everywhere",
            description: null,
            enforcementLevel: "ADVISORY",
            global: true,
            attachments: edges(),
          },
          {
            id: "s2",
            name: "ours",
            description: "d",
            enforcementLevel: "HARD_MANDATORY",
            global: false,
            attachments: edges({ project: edges({ id: "other" }) }, { project: edges({ id: "p1" }) }),
          },
          {
            id: "s3",
            name: "theirs",
            description: null,
            enforcementLevel: "SOFT_MANDATORY",
            global: null,
            attachments: edges({ project: edges({ id: "other" }) }),
          }
        ),
      })
    );

    const result = await projectService.listProjectPolicySets("org", "p1");

    expect(sent().variables).toEqual({ orgId: "org" });
    expect(successData(result)).toEqual([
      {
        id: "s1",
        name: "everywhere",
        description: undefined,
        enforcementLevel: "ADVISORY",
        global: true,
        attachedToProject: false,
      },
      {
        id: "s2",
        name: "ours",
        description: "d",
        enforcementLevel: "HARD_MANDATORY",
        global: false,
        attachedToProject: true,
      },
    ]);
  });
});

const reads: [string, () => Promise<unknown>][] = [
  ["listCollectionsForProject", () => projectService.listCollectionsForProject("org", "p1")],
  ["listProjectPolicySets", () => projectService.listProjectPolicySets("org", "p1")],
];

const FAILED = { isError: true, responseCode: 200, error: { status: "GraphQL request failed", message: "boom" } };

describe("GraphQL failures", () => {
  beforeEach(() => jest.clearAllMocks());

  it.each(reads)("%s returns the old error shape when the GraphQL request fails", async (_name, read) => {
    mockGraphQL.mockResolvedValue({ errors: [{ message: "boom" }] });

    expect(await read()).toEqual(FAILED);
  });

  it.each(reads)("%s fails rather than reading partial data next to errors", async (_name, read) => {
    mockGraphQL.mockResolvedValue({ data: { organization: { edges: [] } }, errors: [{ message: "boom" }] });

    expect(await read()).toEqual(FAILED);
  });
});
