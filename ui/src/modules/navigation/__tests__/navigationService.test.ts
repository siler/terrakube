import {
  findProjectByName,
  findWorkspaceByName,
  listOrganizationNames,
  resolveOrganization,
  searchOrganization,
} from "../navigationService";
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
const lastSent = () => {
  const call = post.mock.lastCall;
  if (call === undefined) {
    throw new Error("Expected a GraphQL request");
  }
  return graphqlBody(call[0]);
};
const failure = (message: string) => ({ errors: [{ message }] });

const orgs = (...names: [string, string][]) => ({
  data: { organization: { edges: names.map(([id, name]) => ({ node: { id, name } })) } },
});

describe("resolveOrganization", () => {
  it("finds an organization by exact name, by id, or by a unique name ignoring case", async () => {
    post.mockResolvedValue(
      orgs(["3fa85f64-5717-4562-b3fc-2c963f66afa6", "JXP"], ["4fa85f64-5717-4562-b3fc-2c963f66afa6", "Admin"])
    );

    expect(await resolveOrganization("JXP")).toMatchObject({ name: "JXP" });
    expect(await resolveOrganization("jxp")).toMatchObject({ name: "JXP" });
    expect(await resolveOrganization("3fa85f64-5717-4562-b3fc-2c963f66afa6")).toMatchObject({ name: "JXP" });
    expect(await resolveOrganization("missing")).toBeNull();
  });

  it("does not guess between organizations that differ only by case", async () => {
    post.mockResolvedValue(orgs(["a", "Data"], ["b", "data"]));

    expect(await resolveOrganization("DATA")).toBeNull();
    expect(await resolveOrganization("data")).toMatchObject({ id: "b" });
  });
});

describe("findWorkspaceByName", () => {
  it("quotes the name so punctuation stays part of it", async () => {
    post.mockResolvedValue({
      data: { organization: { edges: [{ node: { workspace: { edges: [{ node: { id: "w", name: 'a"b' } }] } } }] } },
    });

    const found = await findWorkspaceByName("org", 'a"b');

    expect(found).toEqual({ id: "w", name: 'a"b' });
    expect(lastSent().variables.filter).toBe('name=="a\\"b"');
  });

  it("returns nothing for a name with no match, and fails loudly when the request fails", async () => {
    post.mockResolvedValue({
      data: { organization: { edges: [{ node: { workspace: { edges: [] } } }] } },
    });
    expect(await findWorkspaceByName("org", "x")).toBeNull();

    post.mockResolvedValue(failure("down"));
    await expect(findWorkspaceByName("org", "x")).rejects.toThrow("down");
  });
});

describe("searchOrganization", () => {
  const empty = { data: { organization: { edges: [{ node: {} }] } } };

  beforeEach(() => post.mockReset());

  it("searches for the whole text, so a name with a space can be found", async () => {
    post.mockResolvedValue(empty);

    await searchOrganization("org", "prod east");

    expect(lastSent().variables.filter).toBe('name=ini="*prod east*"');
  });

  it("keeps punctuation inside the quoted value instead of ending it", async () => {
    post.mockResolvedValue(empty);

    await searchOrganization("org", "app(1), x;y");

    expect(lastSent().variables.filter).toBe('name=ini="*app(1), x;y*"');
  });

  it("does not ask the server for an empty search", async () => {
    expect(await searchOrganization("org", "  ")).toEqual({ projects: [], workspaces: [] });
    expect(post).not.toHaveBeenCalled();
  });
});

describe("GraphQL failures", () => {
  const empty = { data: { organization: { edges: [{ node: { project: { edges: [] }, workspace: { edges: [] } } }] } } };

  const reads: [string, () => Promise<unknown>][] = [
    ["listOrganizationNames", () => listOrganizationNames()],
    ["findWorkspaceByName", () => findWorkspaceByName("org", "x")],
    ["findProjectByName", () => findProjectByName("org", "x")],
    ["searchOrganization", () => searchOrganization("org", "x")],
  ];

  beforeEach(() => post.mockReset());

  it.each(reads)("%s rejects with the GraphQL error's message", async (_name, read) => {
    post.mockResolvedValue(failure("boom"));

    await expect(read()).rejects.toThrow(/^boom$/);
  });

  it.each(reads)("%s fails rather than reading partial data next to errors", async (_name, read) => {
    post.mockResolvedValue({ ...empty, ...failure("boom") });

    await expect(read()).rejects.toThrow(/^boom$/);
  });
});
