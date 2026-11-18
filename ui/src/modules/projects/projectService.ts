import axiosInstance from "@/config/axiosConfig";
import type { CreateBody, UpdateBody } from "@/domain/api/writeBodies";
import { graphql } from "@/domain/generated/graphql";
import type { ProjectByIdQuery, ProjectListQuery } from "@/domain/generated/graphql/graphql";
import { apiGraphQL } from "@/modules/api/apiWrapper";
import { ConnectionNode, connectionNodes, graphqlRequest } from "@/modules/api/graphqlRequest";
import { ApiResponse } from "@/modules/api/types";
import {
  listProjectSummaries,
  getProjectIndexCounts,
  getUnassignedSummary,
  getCurrentGroups,
  getDelivery,
  getProjectSummary,
  listAttentionWorkspaces,
  listRecentWorkspaces,
} from "./projectSummaryService";
import {
  listOrganizationTemplates,
  applyProjectDefaultTags,
  listProjectPolicySets,
  listProjectDefaultTags,
  listOrganizationTags,
  addProjectDefaultTag,
  removeProjectDefaultTag,
  listCollectionsForProject,
  attachCollectionToProject,
  detachCollectionFromProject,
} from "./projectConfigService";
import {
  listProjectTeams,
  listProjectAccess,
  addProjectAccess,
  updateProjectAccess,
  removeProjectAccess,
} from "./projectAccessService";
import { getWorkspaceVariableData } from "./projectVariablesService";
import { getDeletePreflight, deletePolicyAttachment, deletePolicyExemption } from "./projectDeleteService";

export * from "./projectSummaryService";
export * from "./projectAccessService";
export * from "./projectConfigService";
export * from "./projectDeleteService";
export * from "./projectVariablesService";

graphql(`
  fragment ProjectFields on Project {
    id
    name
    description
  }
`);

const ProjectList = graphql(`
  query ProjectList($organizationIds: [String]) {
    organization(ids: $organizationIds) {
      edges {
        node {
          project {
            edges {
              node {
                ...ProjectFields
              }
            }
          }
        }
      }
    }
  }
`);

const ProjectById = graphql(`
  query ProjectById($organizationIds: [String], $projectIds: [String]) {
    organization(ids: $organizationIds) {
      edges {
        node {
          projectLandingTab
          executionMode
          project(ids: $projectIds) {
            edges {
              node {
                ...ProjectFields
                landingTab
                defaultTerraformVersion
                defaultExecutionMode
                defaultTemplate
                ownerTeam
              }
            }
          }
        }
      }
    }
  }
`);

type ProjectNode = ConnectionNode<ConnectionNode<ProjectListQuery["organization"]>["project"]>;

const toProject = (node: ProjectNode) => ({
  id: node.id ?? "",
  name: node.name ?? "",
  description: node.description ?? undefined,
});

/** A project as the project pages and pickers show it. */
export type Project = ReturnType<typeof toProject>;

type ProjectOrganization = ConnectionNode<ProjectByIdQuery["organization"]>;
type ProjectDetailsNode = ConnectionNode<ProjectOrganization["project"]>;

const toProjectDetails = (organization: ProjectOrganization | undefined, node: ProjectDetailsNode | undefined) => ({
  ...(node ? toProject(node) : { id: "", name: "", description: undefined }),
  landingTab: node?.landingTab ?? undefined,
  organizationLandingTab: organization?.projectLandingTab ?? undefined,
  defaultTerraformVersion: node?.defaultTerraformVersion ?? undefined,
  defaultExecutionMode: node?.defaultExecutionMode ?? undefined,
  defaultTemplate: node?.defaultTemplate ?? undefined,
  ownerTeam: node?.ownerTeam ?? undefined,
  organizationExecutionMode: organization?.executionMode ?? undefined,
});

/** A project with its defaults and the organization defaults they fall back to, as the project page reads it. */
export type ProjectDetails = ReturnType<typeof toProjectDetails>;

async function listProjects(organizationId: string): Promise<ApiResponse<Project[]>> {
  return apiGraphQL(async () => {
    const data = await graphqlRequest(ProjectList, { organizationIds: [organizationId] });
    return connectionNodes(connectionNodes(data.organization)[0]?.project).map(toProject);
  });
}

async function createProject(organizationId: string, data: { name: string; description?: string }): Promise<void> {
  const body: CreateBody<"project"> = {
    data: {
      type: "project",
      attributes: {
        name: data.name,
        description: data.description ?? "",
      },
    },
  };

  await axiosInstance.post(`organization/${organizationId}/project`, body, {
    headers: { "Content-Type": "application/vnd.api+json" },
  });
}

async function updateProject(
  organizationId: string,
  projectId: string,
  data: {
    name: string;
    description?: string;
    landingTab?: string | null;
    defaultTerraformVersion?: string | null;
    defaultExecutionMode?: string | null;
    defaultTemplate?: string | null;
    ownerTeam?: string | null;
  }
): Promise<void> {
  const body: UpdateBody<"project"> = {
    data: {
      id: projectId,
      type: "project",
      attributes: {
        name: data.name,
        description: data.description ?? "",
        // null clears the override so the organization default applies again.
        ...(data.landingTab !== undefined ? { landingTab: data.landingTab } : {}),
        ...(data.defaultTerraformVersion !== undefined
          ? { defaultTerraformVersion: data.defaultTerraformVersion }
          : {}),
        ...(data.defaultExecutionMode !== undefined ? { defaultExecutionMode: data.defaultExecutionMode } : {}),
        ...(data.defaultTemplate !== undefined ? { defaultTemplate: data.defaultTemplate } : {}),
        ...(data.ownerTeam !== undefined ? { ownerTeam: data.ownerTeam } : {}),
      },
    },
  };

  await axiosInstance.patch(`organization/${organizationId}/project/${projectId}`, body, {
    headers: { "Content-Type": "application/vnd.api+json" },
  });
}

async function getProject(organizationId: string, projectId: string): Promise<ApiResponse<ProjectDetails>> {
  return apiGraphQL(async () => {
    const data = await graphqlRequest(ProjectById, { organizationIds: [organizationId], projectIds: [projectId] });
    const organization = connectionNodes(data.organization)[0];
    return toProjectDetails(organization, connectionNodes(organization?.project)[0]);
  });
}

async function deleteProject(organizationId: string, projectId: string): Promise<void> {
  await axiosInstance.delete(`organization/${organizationId}/project/${projectId}`);
}

const methods = {
  listProjects,
  listProjectSummaries,
  getProjectIndexCounts,
  getUnassignedSummary,
  getCurrentGroups,
  getDelivery,
  getProjectSummary,
  listOrganizationTemplates,
  listProjectTeams,
  getWorkspaceVariableData,
  getDeletePreflight,
  deletePolicyAttachment,
  deletePolicyExemption,
  applyProjectDefaultTags,
  listAttentionWorkspaces,
  listRecentWorkspaces,
  listProjectPolicySets,
  listProjectDefaultTags,
  listOrganizationTags,
  addProjectDefaultTag,
  removeProjectDefaultTag,
  listCollectionsForProject,
  attachCollectionToProject,
  detachCollectionFromProject,
  getProject,
  createProject,
  updateProject,
  deleteProject,
  listProjectAccess,
  addProjectAccess,
  updateProjectAccess,
  removeProjectAccess,
};

export default methods;
