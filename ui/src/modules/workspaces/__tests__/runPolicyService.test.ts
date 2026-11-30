import { parse, visit } from "graphql";
import { listRunPolicyResults, worstResult } from "../runPolicyService";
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

/** The names of the arguments of `field`, however the query text is laid out. */
const argumentsOf = (query: string, name: string) => {
  const args: string[] = [];
  visit(parse(query), {
    Field(field) {
      if (field.name.value === name) args.push(...(field.arguments ?? []).map((arg) => arg.name.value));
    },
  });
  return args;
};

/** Each field path of the query, as `a.b.c`, so a selection can be checked without its layout. */
const fieldPaths = (query: string) => {
  const paths: string[] = [];
  const path: string[] = [];
  visit(parse(query), {
    Field: {
      enter(field) {
        path.push(field.name.value);
        paths.push(path.join("."));
      },
      leave() {
        path.pop();
      },
    },
  });
  return paths;
};

const jobs = (edges: unknown[]) => ({ data: { organization: { edges: [{ node: { job: { edges } } }] } } });

describe("worstResult", () => {
  it("puts a failure before a warning, and anything before a pass", () => {
    expect(worstResult(["PASSED", "FAILED", "WARNING"])).toBe("FAILED");
    expect(worstResult(["PASSED", "WARNING"])).toBe("WARNING");
    expect(worstResult(["PASSED", "OVERRIDDEN"])).toBe("OVERRIDDEN");
  });

  it("is null when there is nothing to report", () => {
    expect(worstResult([])).toBeNull();
    expect(worstResult(["SOMETHING_NEW"])).toBeNull();
  });
});

describe("listRunPolicyResults", () => {
  beforeEach(() => jest.resetAllMocks());

  it("asks for the runs of the workspace without paging them, and reads the worst result of each run", async () => {
    post.mockResolvedValue(
      jobs([
        {
          node: {
            id: "1",
            policyEvaluation: { edges: [{ node: { status: "PASSED" } }, { node: { status: "FAILED" } }] },
          },
        },
        { node: { id: "2", policyEvaluation: { edges: [{ node: { status: "PASSED" } }] } } },
        { node: { id: "3", policyEvaluation: { edges: [] } } },
        { node: { id: "4", policyEvaluation: null } },
      ])
    );

    const results = await listRunPolicyResults("org-1", "ws-1");

    const request = sent();
    expect(request.variables.orgId).toBe("org-1");
    // Only the last 90 days of runs are read, because Job cannot be paged and a workspace can have thousands.
    expect(request.variables.filter).toMatch(/^workspace\.id=="ws-1";createdDate=ge=\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
    expect(argumentsOf(request.query, "job")).toEqual(["filter"]);
    expect(request.query).not.toContain("first");
    expect(results).toEqual({ "1": "FAILED", "2": "PASSED" });
  });

  it("reads an evaluation that has an override as overridden, not as the PASSED the API stores after it", async () => {
    post.mockResolvedValue(
      jobs([
        {
          node: {
            id: "5",
            policyEvaluation: {
              edges: [{ node: { status: "PASSED", override: { edges: [{ node: { id: "o1" } }] } } }],
            },
          },
        },
        {
          node: {
            id: "6",
            policyEvaluation: { edges: [{ node: { status: "PASSED", override: { edges: [] } } }] },
          },
        },
      ])
    );

    const results = await listRunPolicyResults("org-1", "ws-1");

    expect(fieldPaths(sent().query)).toContain(
      "organization.edges.node.job.edges.node.policyEvaluation.edges.node.override.edges.node.id"
    );
    expect(results).toEqual({ "5": "OVERRIDDEN", "6": "PASSED" });
  });

  it("leaves out a run whose only status is one it does not know", async () => {
    post.mockResolvedValue(jobs([{ node: { id: "7", policyEvaluation: { edges: [{ node: { status: null } }] } } }]));

    expect(await listRunPolicyResults("org-1", "ws-1")).toEqual({});
  });

  it("quotes the workspace id, so a malformed one cannot add to the filter", async () => {
    post.mockResolvedValue(jobs([]));

    await listRunPolicyResults("org-1", "x';name=='y");

    expect(sent().variables.filter).toContain(`workspace.id=="x';name=='y"`);
  });

  it("fails when the request fails, so the page can leave the column out", async () => {
    post.mockResolvedValue({ errors: [{ message: "boom" }] });

    await expect(listRunPolicyResults("org-1", "ws-1")).rejects.toThrow(/^boom$/);
  });

  it("fails rather than reading partial data next to errors", async () => {
    post.mockResolvedValue({
      ...jobs([{ node: { id: "1", policyEvaluation: { edges: [{ node: { status: "FAILED" } }] } } }]),
      errors: [{ message: "boom" }],
    });

    await expect(listRunPolicyResults("org-1", "ws-1")).rejects.toThrow(/^boom$/);
  });
});
