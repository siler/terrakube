import axiosInstance from "@/config/axiosConfig";
import { api, fields } from "@/domain/generated/apiPaths";
import { graphql } from "@/domain/generated/graphql";
import { apiGraphQL } from "@/modules/api/apiWrapper";
import { auxiliaryGraphqlRequest, connectionNodes } from "@/modules/api/graphqlRequest";
import { field, isNumber, record } from "@/modules/api/parseBody";
import { ApiResponse } from "@/modules/api/types";
import { isPlanOnlyTemplate } from "@/domain/Jobs/planOnlyTemplate";
import quoteRsql from "@/modules/workspaces/utils/quoteRsql";

const ProjectCollections = graphql(`
  query ProjectCollections($orgId: String!, $filter: String) {
    organization(ids: [$orgId]) {
      edges {
        node {
          collection {
            edges {
              node {
                id
                name
                description
                priority
                item(first: "1", after: "0") {
                  pageInfo {
                    totalRecords
                  }
                }
                reference(filter: $filter) {
                  edges {
                    node {
                      id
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

const ProjectPolicySets = graphql(`
  query ProjectPolicySets($orgId: String!) {
    organization(ids: [$orgId]) {
      edges {
        node {
          policySet {
            edges {
              node {
                id
                name
                description
                enforcementLevel
                global
                attachments {
                  edges {
                    node {
                      project {
                        edges {
                          node {
                            id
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
      }
    }
  }
`);

const PROJECT_TAG_FIELDS = fields.project_tag("tagId", "value");

const TAG_NAME_FIELDS = fields.tag("name");

const TEMPLATE_FIELDS = fields.template("name", "tcl");

export type ProjectCollection = {
  id: string;
  name: string;
  description?: string;
  priority: number;
  variableCount: number;
  referenceId?: string;
};

// Every collection in the organization, marked with the reference that attaches it to this project (if any).
export async function listCollectionsForProject(
  organizationId: string,
  projectId: string
): Promise<ApiResponse<ProjectCollection[]>> {
  return apiGraphQL(
    async () => {
      const data = await auxiliaryGraphqlRequest(ProjectCollections, {
        orgId: organizationId,
        filter: `scope=='PROJECT';project.id==${quoteRsql(projectId)}`,
      });
      return connectionNodes(connectionNodes(data.organization)[0]?.collection).map((node) => ({
        id: node.id ?? "",
        name: node.name ?? "",
        description: node.description ?? undefined,
        priority: node.priority ?? 0,
        variableCount: node.item?.pageInfo?.totalRecords ?? 0,
        referenceId: connectionNodes(node.reference)[0]?.id ?? undefined,
      }));
    },
    { requireAuth: true }
  );
}

export async function attachCollectionToProject(
  organizationId: string,
  projectId: string,
  collectionId: string
): Promise<void> {
  await axiosInstance.post(
    `organization/${organizationId}/collection/${collectionId}/reference`,
    {
      data: {
        type: "reference",
        attributes: { description: `Reference to project ${projectId}`, scope: "PROJECT" },
        relationships: { project: { data: { type: "project", id: projectId } } },
      },
    },
    { headers: { "Content-Type": "application/vnd.api+json" } }
  );
}

export async function detachCollectionFromProject(
  organizationId: string,
  collectionId: string,
  referenceId: string
): Promise<void> {
  await axiosInstance.delete(`organization/${organizationId}/collection/${collectionId}/reference/${referenceId}`);
}

export type ProjectDefaultTag = { id: string; tagId: string; value?: string };

export type OrganizationTag = { id: string; name: string };

export async function listProjectDefaultTags(organizationId: string, projectId: string): Promise<ProjectDefaultTag[]> {
  const tags = await api.organization(organizationId).project(projectId).projectTag().select(PROJECT_TAG_FIELDS);
  return tags.map((tag) => ({ id: tag.id, tagId: tag.tagId, value: tag.value ?? undefined }));
}

export async function listOrganizationTags(organizationId: string): Promise<OrganizationTag[]> {
  const tags = await api.organization(organizationId).tag().select(TAG_NAME_FIELDS);
  return tags.map((tag) => ({ id: tag.id, name: tag.name ?? "" }));
}

export async function addProjectDefaultTag(
  organizationId: string,
  projectId: string,
  tagId: string,
  value?: string
): Promise<void> {
  await axiosInstance.post(
    `organization/${organizationId}/project/${projectId}/projectTag`,
    { data: { type: "project_tag", attributes: { tagId, value: value || null } } },
    { headers: { "Content-Type": "application/vnd.api+json" } }
  );
}

export async function removeProjectDefaultTag(organizationId: string, projectId: string, id: string): Promise<void> {
  await axiosInstance.delete(`organization/${organizationId}/project/${projectId}/projectTag/${id}`);
}

export type ProjectPolicySet = {
  id: string;
  name: string;
  description?: string;
  enforcementLevel: string;
  global: boolean;
  attachedToProject: boolean;
};

// Policy sets that apply to the project: global ones (every workspace) and ones attached to this project.
// Tag and workspace attachments are not listed here because they do not follow the project.
export async function listProjectPolicySets(
  organizationId: string,
  projectId: string
): Promise<ApiResponse<ProjectPolicySet[]>> {
  return apiGraphQL(
    async () => {
      const data = await auxiliaryGraphqlRequest(ProjectPolicySets, { orgId: organizationId });
      const sets: ProjectPolicySet[] = connectionNodes(connectionNodes(data.organization)[0]?.policySet).map(
        (node) => ({
          id: node.id ?? "",
          name: node.name ?? "",
          description: node.description ?? undefined,
          enforcementLevel: node.enforcementLevel ?? "",
          global: !!node.global,
          attachedToProject: connectionNodes(node.attachments).some((attachment) =>
            connectionNodes(attachment.project).some((project) => project.id === projectId)
          ),
        })
      );
      return sets.filter((set) => set.global || set.attachedToProject);
    },
    { requireAuth: true }
  );
}

export type ApplyDefaultTagsResult = { workspaces: number; workspacesChanged: number; tagsAdded: number };

// dryRun only counts what would change, so the UI can show the impact before anything is written.
export async function applyProjectDefaultTags(
  organizationId: string,
  projectId: string,
  dryRun: boolean
): Promise<ApplyDefaultTagsResult> {
  const url = `${
    new URL(window._env_.REACT_APP_TERRAKUBE_API_URL).origin
  }/access-token/v1/projects/organization/${organizationId}/project/${projectId}/default-tags/apply`;
  const response = await axiosInstance.post<unknown>(url, null, { params: { dryRun } });
  const body = record(response.data, "the default tag counts");
  return {
    workspaces: field(body.workspaces, isNumber, "workspace count"),
    workspacesChanged: field(body.workspacesChanged, isNumber, "changed workspace count"),
    tagsAdded: field(body.tagsAdded, isNumber, "added tag count"),
  };
}

export type OrganizationTemplate = { id: string; name: string; planOnly: boolean };

export async function listOrganizationTemplates(organizationId: string): Promise<OrganizationTemplate[]> {
  const templates = await api.organization(organizationId).template().select(TEMPLATE_FIELDS);
  // The template body is base64, which isPlanOnlyTemplate decodes. Only templates that just plan are offered.
  return templates.map((template) => ({
    id: template.id,
    name: template.name ?? "",
    planOnly: isPlanOnlyTemplate(template.tcl ?? undefined),
  }));
}
