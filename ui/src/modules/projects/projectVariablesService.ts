import { graphql } from "@/domain/generated/graphql";
import type { Category, WorkspaceVariableDataQuery } from "@/domain/generated/graphql/graphql";
import { apiGraphQL } from "@/modules/api/apiWrapper";
import { auxiliaryGraphqlRequest, ConnectionNode, connectionNodes } from "@/modules/api/graphqlRequest";
import { ApiResponse } from "@/modules/api/types";
import { CollectionEntry, VariableEntry } from "./effectiveVariables";

export type WorkspaceVariableData = {
  projectId?: string;
  variables: VariableEntry[];
  globals: VariableEntry[];
  collections: CollectionEntry[];
};

// Reading the value of a sensitive variable is denied by the API, and a denied field fails the whole response. So
// values are only asked for on rows that are not sensitive, and sensitive rows are fetched without their value.
const WorkspaceVariableData = graphql(`
  query WorkspaceVariableData($orgId: String!, $workspaceId: String!) {
    organization(ids: [$orgId]) {
      edges {
        node {
          globalvarPlain: globalvar(filter: "sensitive==false") {
            edges {
              node {
                id
                key
                value
                category
                sensitive
                hcl
              }
            }
          }
          globalvarHidden: globalvar(filter: "sensitive==true") {
            edges {
              node {
                id
                key
                category
                sensitive
                hcl
              }
            }
          }
          collection {
            edges {
              node {
                id
                name
                priority
                itemPlain: item(filter: "sensitive==false") {
                  edges {
                    node {
                      id
                      key
                      value
                      category
                      sensitive
                      hcl
                    }
                  }
                }
                itemHidden: item(filter: "sensitive==true") {
                  edges {
                    node {
                      id
                      key
                      category
                      sensitive
                      hcl
                    }
                  }
                }
                reference {
                  edges {
                    node {
                      scope
                      workspace {
                        edges {
                          node {
                            id
                          }
                        }
                      }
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
          workspace(ids: [$workspaceId]) {
            edges {
              node {
                project {
                  edges {
                    node {
                      id
                    }
                  }
                }
                variablePlain: variable(filter: "sensitive==false") {
                  edges {
                    node {
                      id
                      key
                      value
                      category
                      sensitive
                      hcl
                    }
                  }
                }
                variableHidden: variable(filter: "sensitive==true") {
                  edges {
                    node {
                      id
                      key
                      category
                      sensitive
                      hcl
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

/** A variable row as either selection reads it; a sensitive row has no value. */
type VariableNode = {
  id?: string | null;
  key?: string | null;
  value?: string | null;
  category?: Category | null;
  sensitive?: boolean | null;
  hcl?: boolean | null;
};

type ReferenceNode = ConnectionNode<
  ConnectionNode<ConnectionNode<WorkspaceVariableDataQuery["organization"]>["collection"]>["reference"]
>;

const toEntry = (node: VariableNode): VariableEntry => ({
  id: node.id ?? "",
  key: node.key ?? "",
  value: node.value ?? null,
  // The API stores every variable with a category, Terraform by default.
  category: node.category ?? "TERRAFORM",
  sensitive: !!node.sensitive,
  hcl: !!node.hcl,
});

const merged = (plain: VariableNode[], hidden: VariableNode[]): VariableEntry[] => [...plain, ...hidden].map(toEntry);

const SCOPE_ORDER: CollectionEntry["scope"][] = ["WORKSPACE", "PROJECT", "ORGANIZATION"];

// Everything needed to work out the variables of one workspace, read through the same API (and permissions) as the
// variable pages themselves.
export async function getWorkspaceVariableData(
  organizationId: string,
  workspaceId: string
): Promise<ApiResponse<WorkspaceVariableData>> {
  return apiGraphQL(
    async () => {
      const data = await auxiliaryGraphqlRequest(WorkspaceVariableData, { orgId: organizationId, workspaceId });
      const org = connectionNodes(data.organization)[0];
      const workspace = connectionNodes(org?.workspace)[0];
      const projectId = connectionNodes(workspace?.project)[0]?.id ?? undefined;

      const appliedScope = (reference: ReferenceNode): CollectionEntry["scope"] | null => {
        const scope = reference.scope ?? "WORKSPACE";
        if (scope === "WORKSPACE") {
          return connectionNodes(reference.workspace).some((node) => node.id === workspaceId) ? scope : null;
        }
        if (scope === "PROJECT") {
          return projectId && connectionNodes(reference.project).some((node) => node.id === projectId) ? scope : null;
        }
        return scope;
      };

      const collections: CollectionEntry[] = [];
      connectionNodes(org?.collection).forEach((collection) => {
        // A collection can be attached more than once; the narrowest attachment that applies to this workspace wins.
        const scopes = connectionNodes(collection.reference)
          .map(appliedScope)
          .filter((scope) => scope !== null);
        if (scopes.length === 0) {
          return;
        }
        scopes.sort((a, b) => SCOPE_ORDER.indexOf(a) - SCOPE_ORDER.indexOf(b));
        collections.push({
          id: collection.id ?? "",
          name: collection.name ?? "",
          priority: collection.priority ?? 0,
          scope: scopes[0],
          items: merged(connectionNodes(collection.itemPlain), connectionNodes(collection.itemHidden)),
        });
      });

      return {
        projectId,
        variables: merged(connectionNodes(workspace?.variablePlain), connectionNodes(workspace?.variableHidden)),
        globals: merged(connectionNodes(org?.globalvarPlain), connectionNodes(org?.globalvarHidden)),
        collections,
      };
    },
    { requireAuth: true }
  );
}
