import axiosInstance from "@/config/axiosConfig";
import type { CreateBody, UpdateBody } from "@/domain/api/writeBodies";
import { graphql } from "@/domain/generated/graphql";
import type { ProjectAccessListQuery } from "@/domain/generated/graphql/graphql";
import { apiGraphQL } from "@/modules/api/apiWrapper";
import { ConnectionNode, connectionNodes, graphqlRequest } from "@/modules/api/graphqlRequest";
import { ApiResponse } from "@/modules/api/types";
import { getProjectSummary } from "./projectSummaryService";

const ProjectAccessList = graphql(`
  query ProjectAccessList($organizationIds: [String], $projectIds: [String]) {
    organization(ids: $organizationIds) {
      edges {
        node {
          project(ids: $projectIds) {
            edges {
              node {
                projectAccess {
                  edges {
                    node {
                      id
                      name
                      role
                      manageWorkspace
                      manageState
                      manageJob
                      planJob
                      approveJob
                      destroyJob
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`);

type ProjectAccessNode = ConnectionNode<
  ConnectionNode<ConnectionNode<ProjectAccessListQuery["organization"]>["project"]>["projectAccess"]
>;

const toProjectAccess = (node: ProjectAccessNode) => ({
  id: node.id ?? "",
  name: node.name ?? "",
  role: node.role ?? "custom",
  manageWorkspace: node.manageWorkspace ?? false,
  manageState: node.manageState ?? false,
  manageJob: node.manageJob ?? false,
  planJob: node.planJob ?? false,
  approveJob: node.approveJob ?? false,
  destroyJob: node.destroyJob ?? true,
});

/** A team's access to a project, with the API's unset permissions read as their defaults. */
export type ProjectAccessModel = ReturnType<typeof toProjectAccess>;

/** The individual permissions a team gets on every workspace of the project when its role is "custom". */
export type ProjectAccessPermissions = Pick<
  ProjectAccessModel,
  "manageWorkspace" | "manageState" | "planJob" | "approveJob" | "destroyJob"
>;

// Read through the organization, because a caller who only has project access gets nothing from the root project
// collection. A caller who cannot manage the project's access sees the project but an empty list here.
export async function listProjectAccess(
  organizationId: string,
  projectId: string
): Promise<ApiResponse<ProjectAccessModel[]>> {
  return apiGraphQL(async () => {
    const data = await graphqlRequest(ProjectAccessList, {
      organizationIds: [organizationId],
      projectIds: [projectId],
    });
    const project = connectionNodes(connectionNodes(data.organization)[0]?.project)[0];
    return connectionNodes(project?.projectAccess).map(toProjectAccess);
  });
}

export type ProjectTeams = {
  teams: ProjectAccessModel[];
  /** True when the project has teams this caller is not allowed to see, so the list is incomplete. */
  restricted: boolean;
};

// The visible teams, and whether some are hidden: the summary counts every access row, the list only the readable ones.
export async function listProjectTeams(organizationId: string, projectId: string): Promise<ApiResponse<ProjectTeams>> {
  const [access, summary] = await Promise.all([
    listProjectAccess(organizationId, projectId),
    getProjectSummary(organizationId, projectId),
  ]);
  if (access.isError) {
    return {
      isError: true,
      responseCode: access.responseCode,
      error: access.error,
    };
  }
  const teams = access.data ?? [];
  const total = summary.isError ? teams.length : (summary.data?.teamCount ?? teams.length);
  return {
    isError: false,
    responseCode: access.responseCode,
    data: { teams, restricted: teams.length < total },
  };
}

export async function addProjectAccess(
  organizationId: string,
  projectId: string,
  teamName: string,
  role: string,
  permissions?: ProjectAccessPermissions
): Promise<void> {
  const body: CreateBody<"project_access"> = {
    data: {
      type: "project_access",
      attributes: {
        name: teamName,
        role,
        ...permissions,
      },
    },
  };

  await axiosInstance.post(`organization/${organizationId}/project/${projectId}/projectAccess`, body, {
    headers: { "Content-Type": "application/vnd.api+json" },
  });
}

export async function removeProjectAccess(organizationId: string, projectId: string, accessId: string): Promise<void> {
  await axiosInstance.delete(`organization/${organizationId}/project/${projectId}/projectAccess/${accessId}`);
}

export async function updateProjectAccess(
  organizationId: string,
  projectId: string,
  accessId: string,
  role: string,
  permissions?: ProjectAccessPermissions
): Promise<void> {
  const body: UpdateBody<"project_access"> = {
    data: {
      id: accessId,
      type: "project_access",
      attributes: { role, ...permissions },
    },
  };
  await axiosInstance.patch(`organization/${organizationId}/project/${projectId}/projectAccess/${accessId}`, body, {
    headers: { "Content-Type": "application/vnd.api+json" },
  });
}
