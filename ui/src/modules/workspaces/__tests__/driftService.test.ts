import { Kind, parse, visit } from "graphql";
import { listDriftChecks } from "../driftService";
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

const post = mockGraphQL;
const sent = () => {
  const call = post.mock.calls[0];
  if (call === undefined) {
    throw new Error("Expected a GraphQL request");
  }
  return graphqlBody(call[0]);
};

/** The arguments of the `job` field, however the query text is laid out. */
const jobArguments = (query: string) => {
  const args = new Map<string, string>();
  visit(parse(query), {
    Field(field) {
      if (field.name.value !== "job") return;
      (field.arguments ?? []).forEach((arg) => {
        args.set(arg.name.value, arg.value.kind === Kind.STRING ? arg.value.value : arg.value.kind);
      });
    },
  });
  return args;
};

const jobs = (edges: unknown[]) => ({ data: { organization: { edges: [{ node: { job: { edges } } }] } } });

const FAILED = { isError: true, responseCode: 200, error: { status: "GraphQL request failed", message: "boom" } };

describe("listDriftChecks", () => {
  beforeEach(() => jest.resetAllMocks());

  it("asks for the runs the API marked as drift checks, newest first, a bounded number of them", async () => {
    post.mockResolvedValue(jobs([]));

    await listDriftChecks("org-1", "ws-1", 6);

    const request = sent();
    expect(request.variables.orgId).toBe("org-1");
    expect(request.variables.filter).toMatch(
      /^workspace\.id=="ws-1";driftResult=isnull=false;createdDate=ge=\d{4}-\d{2}-\d{2}T[\d:.]+Z$/
    );
    const args = jobArguments(request.query);
    expect(args.get("sort")).toBe("-createdDate");
    // Job cannot be paginated by Elide ("Cannot paginate job"), so the page size is applied after reading.
    expect([...args.keys()].sort()).toEqual(["filter", "sort"]);
    expect(request.query).not.toContain("first");
  });

  it("keeps only the newest checks up to the limit", async () => {
    post.mockResolvedValue(
      jobs([
        { node: { id: "3", driftResult: "drift" } },
        { node: { id: "2", driftResult: "clean" } },
        { node: { id: "1", driftResult: "clean" } },
      ])
    );

    const response = await listDriftChecks("org-1", "ws-1", 2);

    expect(successData(response).map((check) => check.id)).toEqual(["3", "2"]);
  });

  it("quotes the workspace id, so a malformed one cannot add to the filter", async () => {
    post.mockResolvedValue(jobs([]));

    await listDriftChecks("org-1", "x';name=='y");

    expect(sent().variables.filter).toContain(`workspace.id=="x';name=='y"`);
  });

  it("reads each check with its result and counts, and keeps missing counts as null", async () => {
    post.mockResolvedValue(
      jobs([
        {
          node: {
            id: "9",
            createdDate: "2026-11-14T02:00:00Z",
            driftResult: "drift",
            planAdd: 0,
            planChange: 2,
            planDestroy: 0,
          },
        },
        { node: { id: "8", createdDate: null, driftResult: "clean", planAdd: null, planChange: null } },
      ])
    );

    const response = await listDriftChecks("org-1", "ws-1");

    expect(successData(response)).toEqual([
      { id: "9", createdDate: "2026-11-14T02:00:00Z", result: "drift", add: 0, change: 2, destroy: 0 },
      { id: "8", createdDate: undefined, result: "clean", add: null, change: null, destroy: null },
    ]);
  });

  it("reads an organization it cannot see as no checks", async () => {
    post.mockResolvedValue({ data: { organization: { edges: [] } } });

    expect(successData(await listDriftChecks("org-1", "ws-1"))).toEqual([]);
  });

  it("returns the old error shape when the GraphQL request fails", async () => {
    post.mockResolvedValue({ errors: [{ message: "boom" }] });

    expect(await listDriftChecks("org-1", "ws-1")).toEqual(FAILED);
  });

  it("fails rather than reading partial data next to errors", async () => {
    post.mockResolvedValue({ ...jobs([{ node: { id: "9", driftResult: "drift" } }]), errors: [{ message: "boom" }] });

    expect(await listDriftChecks("org-1", "ws-1")).toEqual(FAILED);
  });
});
