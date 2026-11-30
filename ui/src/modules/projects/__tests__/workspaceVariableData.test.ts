import { Kind, parse, visit, type ASTNode } from "graphql";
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

const edges = (...nodes: unknown[]) => ({ edges: nodes.map((node) => ({ node })) });
const entry = (key: string, extra = {}) => ({ id: key, key, category: "ENV", sensitive: false, hcl: false, ...extra });

function answer() {
  return {
    data: {
      organization: {
        edges: [
          {
            node: {
              globalvarPlain: edges(entry("TF_VAR_env", { value: "prod" })),
              globalvarHidden: edges(),
              collection: edges(
                {
                  id: "c1",
                  name: "payments-common",
                  priority: 10,
                  itemPlain: edges(entry("LOG_LEVEL", { value: "info" })),
                  itemHidden: edges(entry("DB_PASSWORD", { sensitive: true })),
                  reference: edges(
                    { scope: "PROJECT", workspace: edges(), project: edges({ id: "p1" }) },
                    { scope: "PROJECT", workspace: edges(), project: edges({ id: "other" }) }
                  ),
                },
                {
                  id: "c2",
                  name: "someone-elses",
                  priority: 1,
                  itemPlain: edges(entry("X", { value: "1" })),
                  itemHidden: edges(),
                  reference: edges({ scope: "WORKSPACE", workspace: edges({ id: "another-ws" }), project: edges() }),
                }
              ),
              workspace: edges({
                project: edges({ id: "p1" }),
                variablePlain: edges(entry("AWS_REGION", { value: "eu-west-1" })),
                variableHidden: edges(entry("TOKEN", { sensitive: true })),
              }),
            },
          },
        ],
      },
    },
  };
}

const FAILED = { isError: true, responseCode: 200, error: { status: "GraphQL request failed", message: "boom" } };

const isAliasedField = (node: ASTNode | readonly ASTNode[]): boolean =>
  !Array.isArray(node) && "kind" in node && node.kind === Kind.FIELD && node.alias !== undefined;

/** Each aliased field of the query: the field it reads, its filter, and whether anything below it asks for a value. */
const aliasedSelections = (query: string) => {
  const found = new Map<string, { field: string; filter?: string; value: boolean }>();
  visit(parse(query), {
    Field(node) {
      if (node.alias === undefined) {
        return;
      }
      const filter = node.arguments?.find((argument) => argument.name.value === "filter")?.value;
      let value = false;
      visit(node, {
        Field(inner) {
          value ||= inner.name.value === "value";
        },
      });
      found.set(node.alias.value, {
        field: node.name.value,
        filter: filter?.kind === Kind.STRING ? filter.value : undefined,
        value,
      });
    },
  });
  return found;
};

/** True when some `value` field is not under a selection aliased as plain rows. */
const valueOutsidePlain = (query: string) => {
  let outside = false;
  visit(parse(query), {
    Field(node, _key, _parent, _path, ancestors) {
      if (node.name.value !== "value") {
        return;
      }
      const plain = ancestors.some(
        (ancestor) =>
          isAliasedField(ancestor) && "alias" in ancestor && ancestor.alias?.value.endsWith("Plain") === true
      );
      outside ||= !plain;
    },
  });
  return outside;
};

describe("getWorkspaceVariableData", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGraphQL.mockResolvedValue(answer());
  });

  it("never asks for the value of a sensitive variable, because the API denies it and fails the response", async () => {
    await projectService.getWorkspaceVariableData("org", "ws-1");

    const selections = aliasedSelections(sent().query);
    for (const name of ["globalvar", "item", "variable"]) {
      expect(selections.get(`${name}Hidden`)).toEqual({ field: name, filter: "sensitive==true", value: false });
      expect(selections.get(`${name}Plain`)).toEqual({ field: name, filter: "sensitive==false", value: true });
    }
    expect(valueOutsidePlain(sent().query)).toBe(false);
  });

  it("merges plain and hidden rows, with the sensitive ones carrying no value", async () => {
    const response = await projectService.getWorkspaceVariableData("org", "ws-1");

    expect(
      successData(response)
        .variables.map((item) => item.key)
        .sort()
    ).toEqual(["AWS_REGION", "TOKEN"]);
    expect(successData(response).variables.find((item) => item.key === "TOKEN")).toMatchObject({
      sensitive: true,
      value: null,
    });
    expect(successData(response).globals).toHaveLength(1);
  });

  it("keeps only the collections that apply to this workspace, at the narrowest scope that matches", async () => {
    const response = await projectService.getWorkspaceVariableData("org", "ws-1");

    expect(successData(response).projectId).toBe("p1");
    expect(successData(response).collections).toHaveLength(1);
    expect(successData(response).collections[0]).toMatchObject({ id: "c1", scope: "PROJECT", priority: 10 });
    expect(
      successData(response)
        .collections[0].items.map((item) => item.key)
        .sort()
    ).toEqual(["DB_PASSWORD", "LOG_LEVEL"]);
  });

  it("returns the old error shape when the GraphQL request fails", async () => {
    mockGraphQL.mockResolvedValue({ errors: [{ message: "boom" }] });

    const response = await projectService.getWorkspaceVariableData("org", "ws-1");

    expect(response).toEqual(FAILED);
  });

  it("fails rather than reading partial data next to errors", async () => {
    mockGraphQL.mockResolvedValue({ ...answer(), errors: [{ message: "boom" }] });

    const response = await projectService.getWorkspaceVariableData("org", "ws-1");

    expect(response).toEqual(FAILED);
  });
});
