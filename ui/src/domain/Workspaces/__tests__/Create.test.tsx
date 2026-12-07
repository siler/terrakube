import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { CreateWorkspace } from "../Create";

const getMock = jest.fn<Promise<unknown>, [url: string, config?: unknown]>();
const organizationSelectMock = jest.fn<Promise<unknown>, []>();
const sshSelectMock = jest.fn<Promise<unknown[]>, []>();
const templateSelectMock = jest.fn<Promise<unknown[]>, []>();
const vcsSelectMock = jest.fn<Promise<unknown[]>, []>();
const listProjectsMock = jest.fn<Promise<{ isError: boolean; data: { id: string; name: string }[] }>, [string]>();
const getProjectMock = jest.fn<Promise<{ isError: boolean; data: object }>, [string, string]>();

jest.mock("../../../config/axiosConfig", () => ({
  __esModule: true,
  default: { get: (...args: Parameters<typeof getMock>) => getMock(...args), post: jest.fn() },
  getErrorMessage: () => "error",
}));

jest.mock("../../generated/apiPaths", () => ({
  ...jest.requireActual<typeof import("../../generated/apiPaths")>("../../generated/apiPaths"),
  api: {
    organization: () => ({
      select: () => organizationSelectMock(),
      ssh: () => ({ select: () => sshSelectMock() }),
      template: () => ({ select: () => templateSelectMock() }),
      vcs: () => ({ select: () => vcsSelectMock() }),
    }),
  },
}));

jest.mock("@/modules/organizations/organizationService", () => ({
  __esModule: true,
  default: { getOrganizationNameGraphQL: () => Promise.resolve("acme") },
}));

jest.mock("@/modules/projects/projectService", () => ({
  __esModule: true,
  default: {
    listProjects: (...args: Parameters<typeof listProjectsMock>) => listProjectsMock(...args),
    getProject: (...args: Parameters<typeof getProjectMock>) => getProjectMock(...args),
  },
}));

jest.mock("@/components/layout/PageWrapper/PageWrapper", () => ({
  __esModule: true,
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const renderCreate = (initialEntry = "/organizations/org-1/workspaces/create") =>
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/organizations/:orgid/workspaces/create" element={<CreateWorkspace />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  [
    getMock,
    organizationSelectMock,
    sshSelectMock,
    templateSelectMock,
    vcsSelectMock,
    listProjectsMock,
    getProjectMock,
  ].forEach((mock) => mock.mockReset());
  organizationSelectMock.mockResolvedValue({ id: "org-1", default_project_id: null });
  sshSelectMock.mockResolvedValue([]);
  templateSelectMock.mockResolvedValue([{ id: "tpl-1", name: "Plan and apply" }]);
  vcsSelectMock.mockResolvedValue([{ id: "vcs-1", name: "acme-github", vcsType: "GITHUB" }]);
  listProjectsMock.mockResolvedValue({ isError: false, data: [] });
  getProjectMock.mockResolvedValue({ isError: false, data: {} });
});

describe("CreateWorkspace", () => {
  it("still loads VCS connections when the version indexes are malformed", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    // Terraform's index should be an object and OpenTofu's an array; serve each the other shape.
    getMock.mockImplementation((url: string) =>
      Promise.resolve({ data: url.endsWith("/tofu/index.json") ? { versions: {} } : null })
    );
    renderCreate();

    await waitFor(() => expect(vcsSelectMock).toHaveBeenCalled());
    await userEvent.click(await screen.findByAltText("OpenTofu"));
    await userEvent.click(screen.getByText("Version control workflow"));

    expect(await screen.findByRole("button", { name: /acme-github/ })).toBeInTheDocument();
    expect(getMock).toHaveBeenCalledWith(expect.stringMatching(/\/tofu\/index\.json$/));
    expect(consoleError).not.toHaveBeenCalledWith("Failed to load workspace creation data:", expect.anything());
    consoleError.mockRestore();
  });
});

describe("CreateWorkspace default project pre-selection", () => {
  const DEFAULT_PROJECT_HINT =
    "Pre-selected from the organization's default project. You can change it or choose (No project).";
  const NO_PROJECT_HINT = "Optional. Assigning a project lets you group and filter workspaces.";

  const setupProjects = (defaultProjectId: string | null) => {
    getMock.mockResolvedValue({ data: { versions: { "1.9.0": {} } } });
    organizationSelectMock.mockResolvedValue({ id: "org-1", default_project_id: defaultProjectId });
    listProjectsMock.mockResolvedValue({
      isError: false,
      data: [
        { id: "proj-1", name: "Platform" },
        { id: "proj-2", name: "Data" },
      ],
    });
  };

  it("pre-selects the organization default_project_id when no projectId query param is provided", async () => {
    setupProjects("proj-1");
    renderCreate();

    expect(await screen.findByText(DEFAULT_PROJECT_HINT)).toBeInTheDocument();
    expect(screen.getByText("Platform")).toBeInTheDocument();
    expect(getProjectMock).toHaveBeenCalledWith("org-1", "proj-1");
  });

  it("prefers the projectId query param over the organization default_project_id", async () => {
    setupProjects("proj-1");
    renderCreate("/organizations/org-1/workspaces/create?projectId=proj-2");

    await waitFor(() => expect(getProjectMock).toHaveBeenCalledWith("org-1", "proj-2"));
    expect(screen.getByText("Data")).toBeInTheDocument();
    expect(screen.queryByText(DEFAULT_PROJECT_HINT)).not.toBeInTheDocument();
  });

  it("leaves the project unselected when organization default_project_id is null", async () => {
    setupProjects(null);
    renderCreate();

    await waitFor(() => expect(listProjectsMock).toHaveBeenCalledWith("org-1"));
    expect(getProjectMock).not.toHaveBeenCalled();
    expect(screen.getByText(NO_PROJECT_HINT)).toBeInTheDocument();
  });

  it("still loads the projects when the organization read fails", async () => {
    setupProjects(null);
    organizationSelectMock.mockRejectedValue(new Error("forbidden"));
    renderCreate();

    await waitFor(() => expect(listProjectsMock).toHaveBeenCalledWith("org-1"));
    expect(getProjectMock).not.toHaveBeenCalled();
    expect(screen.getByText(NO_PROJECT_HINT)).toBeInTheDocument();
  });
});
