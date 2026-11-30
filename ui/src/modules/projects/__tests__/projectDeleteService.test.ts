import axiosInstance from "@/config/axiosConfig";
import { getDeletePreflight } from "../projectDeleteService";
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

const inOrganization = (node: unknown) => ({ data: { organization: { edges: [{ node }] } } });

const edges = (...nodes: unknown[]) => ({ edges: nodes.map((node) => ({ node })) });

const FAILED = { errors: [{ message: "boom" }] };

const POLICIES = inOrganization({
  policySet: edges(
    {
      id: "ps1",
      attachments: edges({ id: "a1", project: edges({ id: "p1" }) }, { id: "a2", project: edges({ id: "other" }) }),
      exemptions: edges({ id: "e1", project: edges({ id: "p1" }) }),
    },
    { id: "ps2", attachments: edges({ id: "a3", project: edges({ id: "p1" }) }), exemptions: null }
  ),
});

const SUMMARY = inOrganization({ projectSummary: edges({ id: "p1", name: "Payments", teamCount: 3 }) });

const COLLECTIONS = inOrganization({
  collection: edges(
    { id: "c1", name: "attached", priority: 1, item: null, reference: edges({ id: "r1" }) },
    { id: "c2", name: "not attached", priority: 1, item: null, reference: edges() }
  ),
});

// One answer per read the pre-flight makes, told apart by what each query selects.
const answer = (answers: { policies?: unknown; summary?: unknown; collections?: unknown }) =>
  mockGraphQL.mockImplementation((body) => {
    const { query } = graphqlBody(body);
    if (query.includes("exemptions")) {
      return Promise.resolve(answers.policies ?? POLICIES);
    }
    if (query.includes("projectSummary")) {
      return Promise.resolve(answers.summary ?? SUMMARY);
    }
    return Promise.resolve(answers.collections ?? COLLECTIONS);
  });

describe("getDeletePreflight", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    get.mockResolvedValue({ data: { data: [{ type: "project_tag", id: "pt1", attributes: { tagId: "t1" } }] } });
  });

  it("lists what points at the project: its policy attachments and exemptions, teams, collections and tags", async () => {
    answer({});

    const preflight = await getDeletePreflight("org", "p1");

    expect(preflight).toEqual({
      failed: [],
      teamCount: 3,
      attachments: [
        { id: "a1", policySetId: "ps1" },
        { id: "a3", policySetId: "ps2" },
      ],
      exemptions: [{ id: "e1", policySetId: "ps1" }],
      collections: [{ id: "c1", name: "attached", referenceId: "r1" }],
      defaultTagCount: 1,
    });
  });

  it("names the reads that failed, so an empty list is not taken for nothing attached", async () => {
    answer({ policies: FAILED, collections: FAILED, summary: FAILED });
    get.mockRejectedValue(new Error("tags down"));

    const preflight = await getDeletePreflight("org", "p1");

    expect(preflight).toEqual({
      failed: ["policy sets", "variable collections"],
      teamCount: null,
      attachments: [],
      exemptions: [],
      collections: [],
      defaultTagCount: 0,
    });
  });

  it("treats policy sets that came back with errors next to partial data as failed", async () => {
    answer({ policies: { ...POLICIES, errors: [{ message: "boom" }] } });

    const preflight = await getDeletePreflight("org", "p1");

    expect(preflight.failed).toEqual(["policy sets"]);
    expect(preflight.attachments).toEqual([]);
  });
});
