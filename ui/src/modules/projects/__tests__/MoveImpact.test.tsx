import { render, screen } from "@testing-library/react";
import type { ApiResponse } from "@/modules/api/types";
import type { ProjectTeams } from "../projectAccessService";
import projectService from "../projectService";
import MoveImpact from "../MoveImpact";

jest.mock("../projectService", () => ({
  __esModule: true,
  default: {
    listProjectTeams: jest.fn(),
    listProjectPolicySets: jest.fn(),
    listCollectionsForProject: jest.fn(),
    listProjectDefaultTags: jest.fn(),
    listOrganizationTags: jest.fn(),
  },
}));

const listTeams = jest.mocked(projectService.listProjectTeams);
const listPolicySets = jest.mocked(projectService.listProjectPolicySets);
const listCollections = jest.mocked(projectService.listCollectionsForProject);
const listDefaultTags = jest.mocked(projectService.listProjectDefaultTags);
const listOrganizationTags = jest.mocked(projectService.listOrganizationTags);

const ok = <T,>(data: T): ApiResponse<T> => ({ isError: false, responseCode: 200, data });

// MoveImpact only reads the team's name; the rest of the access row is the service's full shape.
const team = (name: string): ProjectTeams["teams"][number] => ({
  id: name,
  name,
  role: "custom",
  manageWorkspace: false,
  manageState: false,
  manageJob: false,
  planJob: false,
  approveJob: false,
  destroyJob: true,
});

describe("MoveImpact", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    listOrganizationTags.mockResolvedValue([{ id: "t1", name: "env" }]);
    listDefaultTags.mockImplementation(async (_org, project) =>
      project === "target" ? [{ id: "x", tagId: "t1", value: "prod" }] : []
    );
    listTeams.mockImplementation(async (_org, project) =>
      ok({
        teams: project === "target" ? [team("payments-devs"), team("shared")] : [team("platform"), team("shared")],
        restricted: false,
      })
    );
    listPolicySets.mockImplementation(async (_org, project) =>
      ok(
        project === "target"
          ? [
              {
                id: "p1",
                name: "pwd-guardrails",
                enforcementLevel: "SOFT_MANDATORY",
                global: false,
                attachedToProject: true,
              },
            ]
          : [{ id: "g", name: "baseline", enforcementLevel: "HARD_MANDATORY", global: true, attachedToProject: false }]
      )
    );
    listCollections.mockImplementation(async (_org, project) =>
      ok(
        project === "target"
          ? [{ id: "c1", name: "payments-common", priority: 1, variableCount: 2, referenceId: "r" }]
          : [{ id: "c1", name: "payments-common", priority: 1, variableCount: 2 }]
      )
    );
  });

  it("explains access, policy, variables and tags before anything is moved", async () => {
    render(
      <MoveImpact
        orgid="org"
        sourceProjectId="source"
        targetProjectId="target"
        targetName="payments-prod"
        workspaceCount={3}
      />
    );

    expect(
      await screen.findByText(/1 team gains access \(payments-devs\), 1 team loses access \(platform\)/)
    ).toBeInTheDocument();
    expect(screen.getByText("pwd-guardrails starts applying (Soft mandatory)")).toBeInTheDocument();
    expect(screen.getByText('Collection "payments-common" starts applying')).toBeInTheDocument();
    expect(screen.getByText("Will inherit env:prod")).toBeInTheDocument();
    expect(screen.getByText("Access granted directly on a workspace is kept.")).toBeInTheDocument();
  });

  it("does not claim access changes when the team lists cannot be read", async () => {
    listTeams.mockResolvedValue({ isError: true, responseCode: 200 });

    render(
      <MoveImpact
        orgid="org"
        sourceProjectId="source"
        targetProjectId="target"
        targetName="payments-prod"
        workspaceCount={1}
      />
    );

    expect(await screen.findByText("You can see these projects but not who has access to them.")).toBeInTheDocument();
    expect(screen.queryByText(/gain access/)).not.toBeInTheDocument();
  });

  it("does not claim access changes when some teams are hidden from the caller", async () => {
    listTeams.mockResolvedValue(ok({ teams: [team("visible")], restricted: true }));

    render(
      <MoveImpact
        orgid="org"
        sourceProjectId="source"
        targetProjectId="target"
        targetName="payments-prod"
        workspaceCount={1}
      />
    );

    expect(await screen.findByText("You can see these projects but not who has access to them.")).toBeInTheDocument();
  });

  it("treats workspaces without a project as having nothing to lose", async () => {
    render(
      <MoveImpact
        orgid="org"
        sourceProjectId={null}
        targetProjectId="target"
        targetName="payments-prod"
        workspaceCount={1}
      />
    );

    expect(await screen.findByText(/2 teams gain access \(payments-devs, shared\)/)).toBeInTheDocument();
    expect(listTeams).not.toHaveBeenCalledWith("org", "source");
  });

  it("says when nothing changes", async () => {
    listTeams.mockResolvedValue(ok({ teams: [], restricted: false }));
    listPolicySets.mockResolvedValue(ok([]));
    listCollections.mockResolvedValue(ok([]));
    listDefaultTags.mockResolvedValue([]);

    render(
      <MoveImpact
        orgid="org"
        sourceProjectId="source"
        targetProjectId="target"
        targetName="payments-prod"
        workspaceCount={1}
      />
    );

    expect(await screen.findByText("Nothing changes for access, policy, variables or tags.")).toBeInTheDocument();
  });

  it("does not claim nothing changes when a lookup failed", async () => {
    listPolicySets.mockResolvedValue({ isError: true, responseCode: 200 });
    listCollections.mockResolvedValue({ isError: true, responseCode: 200 });
    listDefaultTags.mockRejectedValue(new Error("boom"));
    listTeams.mockResolvedValue(ok({ teams: [], restricted: false }));
    render(
      <MoveImpact
        orgid="org"
        sourceProjectId={null}
        targetProjectId="target"
        targetName="payments-prod"
        workspaceCount={1}
      />
    );

    expect(await screen.findByText(/policy sets that start or stop applying are not listed/)).toBeInTheDocument();
    expect(screen.getByText(/collections that start or stop applying are not listed/)).toBeInTheDocument();
    expect(screen.getByText(/default tags the workspaces inherit are not listed/)).toBeInTheDocument();
    expect(screen.queryByText("Nothing changes for access, policy, variables or tags.")).not.toBeInTheDocument();
  });
});
