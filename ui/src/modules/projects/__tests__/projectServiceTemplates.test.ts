import axiosInstance from "@/config/axiosConfig";
import projectService from "../projectService";

jest.mock("@/config/axiosConfig", () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

const get = jest.mocked(axiosInstance.get);
const post = jest.mocked(axiosInstance.post);

const requestedPath = () => {
  const call = get.mock.lastCall;
  if (call === undefined) {
    throw new Error("Expected a GET request");
  }
  return call[0];
};

// The API serves a template's flow base64 encoded, as the template editor stores it.
const template = (id: string, flow: string) => ({ type: "template", id, attributes: { name: id, tcl: btoa(flow) } });

describe("listOrganizationTemplates", () => {
  beforeEach(() => jest.clearAllMocks());

  it("marks, from the real response, the templates that only plan", async () => {
    get.mockResolvedValue({
      data: {
        data: [
          template("plan", "flow:\n  - type: terraformPlan\n    step: 100\n"),
          template(
            "plans",
            "flow:\n  - type: terraformPlan\n    step: 100\n  - type: terraformPlanDestroy\n    step: 200\n"
          ),
          template("apply", "flow:\n  - type: terraformPlan\n    step: 100\n  - type: terraformApply\n    step: 200\n"),
          // A step that names its number before its type is still an apply.
          template(
            "apply-step-first",
            "flow:\n  - type: terraformPlan\n    step: 100\n  - step: 200\n    type: terraformApply\n"
          ),
          { type: "template", id: "unreadable", attributes: { name: "unreadable", tcl: "not base64 %%%" } },
          { type: "template", id: "empty", attributes: { name: "empty", tcl: null } },
        ],
      },
    });

    const templates = await projectService.listOrganizationTemplates("org");

    expect(requestedPath()).toMatch(/^organization\/org\/template(\?|$)/);
    expect(Object.fromEntries(templates.map((item) => [item.id, item.planOnly]))).toEqual({
      plan: true,
      plans: true,
      apply: false,
      "apply-step-first": false,
      unreadable: false,
      empty: false,
    });
    expect(templates[0]).toEqual({ id: "plan", name: "plan", planOnly: true });
  });
});

describe("listProjectDefaultTags", () => {
  beforeEach(() => jest.clearAllMocks());

  it("reads the project's default tags, an unset value left out", async () => {
    get.mockResolvedValue({
      data: {
        data: [
          { type: "project_tag", id: "pt1", attributes: { tagId: "t1", value: "prod" } },
          { type: "project_tag", id: "pt2", attributes: { tagId: "t2", value: null } },
        ],
      },
    });

    const tags = await projectService.listProjectDefaultTags("org", "p1");

    expect(requestedPath()).toMatch(/^organization\/org\/project\/p1\/projectTag(\?|$)/);
    expect(tags).toEqual([
      { id: "pt1", tagId: "t1", value: "prod" },
      { id: "pt2", tagId: "t2", value: undefined },
    ]);
  });
});

describe("listOrganizationTags", () => {
  beforeEach(() => jest.clearAllMocks());

  it("reads the organization's tags by id and name", async () => {
    get.mockResolvedValue({ data: { data: [{ type: "tag", id: "t1", attributes: { name: "env" } }] } });

    const tags = await projectService.listOrganizationTags("org");

    expect(requestedPath()).toMatch(/^organization\/org\/tag(\?|$)/);
    expect(tags).toEqual([{ id: "t1", name: "env" }]);
  });
});

describe("applyProjectDefaultTags", () => {
  beforeEach(() => jest.clearAllMocks());

  it("asks the API to apply, or only count, the default tags and returns what it reports", async () => {
    post.mockResolvedValue({ data: { workspaces: 4, workspacesChanged: 2, tagsAdded: 3 } });

    const result = await projectService.applyProjectDefaultTags("org", "p1", true);

    expect(post).toHaveBeenCalledWith(
      expect.stringMatching(/\/access-token\/v1\/projects\/organization\/org\/project\/p1\/default-tags\/apply$/),
      null,
      { params: { dryRun: true } }
    );
    expect(result).toEqual({ workspaces: 4, workspacesChanged: 2, tagsAdded: 3 });
  });
});
