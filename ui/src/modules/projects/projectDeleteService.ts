import axiosInstance from "@/config/axiosConfig";
import { graphql } from "@/domain/generated/graphql";
import { apiGraphQL } from "@/modules/api/apiWrapper";
import { auxiliaryGraphqlRequest, connectionNodes } from "@/modules/api/graphqlRequest";
import { getProjectSummary } from "./projectSummaryService";
import { listCollectionsForProject, listProjectDefaultTags } from "./projectConfigService";

export type DeletePreflight = {
  /** Null when the team list cannot be read by this caller. */
  teamCount: number | null;
  attachments: { id: string; policySetId: string }[];
  exemptions: { id: string; policySetId: string }[];
  collections: { id: string; name: string; referenceId: string }[];
  defaultTagCount: number;
  /** The reads that failed. While any did, an empty list means nothing is known, not that nothing is attached. */
  failed: ("policy sets" | "variable collections")[];
};

const ProjectPolicyLinks = graphql(`
  query ProjectPolicyLinks($orgId: String!) {
    organization(ids: [$orgId]) {
      edges {
        node {
          policySet {
            edges {
              node {
                id
                attachments {
                  edges {
                    node {
                      id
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
                exemptions {
                  edges {
                    node {
                      id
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

// Everything that points at the project besides its workspaces, so the dialog can say what the delete removes.
export async function getDeletePreflight(organizationId: string, projectId: string): Promise<DeletePreflight> {
  const [policies, access, collections, tags] = await Promise.all([
    apiGraphQL(
      async () => {
        const data = await auxiliaryGraphqlRequest(ProjectPolicyLinks, { orgId: organizationId });
        return connectionNodes(connectionNodes(data.organization)[0]?.policySet);
      },
      { requireAuth: true }
    ),
    getProjectSummary(organizationId, projectId),
    listCollectionsForProject(organizationId, projectId),
    listProjectDefaultTags(organizationId, projectId).catch(() => []),
  ]);
  const attachments: DeletePreflight["attachments"] = [];
  const exemptions: DeletePreflight["exemptions"] = [];
  const onProject = (projects: { id?: string | null }[]) => projects.some((project) => project.id === projectId);
  (policies.isError ? [] : policies.data).forEach((set) => {
    const policySetId = set.id ?? "";
    connectionNodes(set.attachments).forEach((attachment) => {
      if (onProject(connectionNodes(attachment.project))) {
        attachments.push({ id: attachment.id ?? "", policySetId });
      }
    });
    connectionNodes(set.exemptions).forEach((exemption) => {
      if (onProject(connectionNodes(exemption.project))) {
        exemptions.push({ id: exemption.id ?? "", policySetId });
      }
    });
  });
  const failed: DeletePreflight["failed"] = [];
  if (policies.isError) {
    failed.push("policy sets");
  }
  if (collections.isError) {
    failed.push("variable collections");
  }
  return {
    failed,
    teamCount: access.isError ? null : (access.data?.teamCount ?? null),
    attachments,
    exemptions,
    collections: (collections.isError ? [] : collections.data).flatMap(({ id, name, referenceId }) =>
      referenceId ? [{ id, name, referenceId }] : []
    ),
    defaultTagCount: tags.length,
  };
}

export async function deletePolicyAttachment(policySetId: string, id: string): Promise<void> {
  await axiosInstance.delete(`policy_set/${policySetId}/attachments/${id}`);
}

export async function deletePolicyExemption(id: string): Promise<void> {
  await axiosInstance.delete(`policy_exemption/${id}`);
}
