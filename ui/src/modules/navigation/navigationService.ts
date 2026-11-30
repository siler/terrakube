import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import { graphql } from "@/domain/generated/graphql";
import { apiGraphQL } from "@/modules/api/apiWrapper";
import { auxiliaryGraphqlRequest, connectionNodes } from "@/modules/api/graphqlRequest";
import { isOrgId } from "@/config/orgId";
import quoteRsql from "@/modules/workspaces/utils/quoteRsql";
import containsFilter from "@/modules/workspaces/utils/containsFilter";

export type NamedItem = { id: string; name: string };

const OrganizationNames = graphql(`
  query OrganizationNames {
    organization {
      edges {
        node {
          id
          name
        }
      }
    }
  }
`);

// project and workspace names are unique within an organization, so one row is the answer.
const WorkspaceByName = graphql(`
  query WorkspaceByName($orgId: String!, $filter: String) {
    organization(ids: [$orgId]) {
      edges {
        node {
          workspace(first: "2", after: "0", filter: $filter) {
            edges {
              node {
                id
                name
              }
            }
          }
        }
      }
    }
  }
`);

const ProjectByName = graphql(`
  query ProjectByName($orgId: String!, $filter: String) {
    organization(ids: [$orgId]) {
      edges {
        node {
          project(first: "2", after: "0", filter: $filter) {
            edges {
              node {
                id
                name
              }
            }
          }
        }
      }
    }
  }
`);

const SearchOrganization = graphql(`
  query SearchOrganization($orgId: String!, $first: StringOrInt, $filter: String) {
    organization(ids: [$orgId]) {
      edges {
        node {
          project(first: $first, after: "0", sort: "+name", filter: $filter) {
            edges {
              node {
                id
                name
              }
            }
          }
          workspace(first: $first, after: "0", sort: "+name", filter: $filter) {
            edges {
              node {
                id
                name
              }
            }
          }
        }
      }
    }
  }
`);

async function read<R, V>(document: TypedDocumentNode<R, V>, variables: V): Promise<R> {
  const result = await apiGraphQL(() => auxiliaryGraphqlRequest(document, variables), { requireAuth: true });
  if (result.isError) throw new Error(result.error?.message ?? "The request failed");
  return result.data;
}

const named = (node: { id?: string | null; name?: string | null }): NamedItem => ({
  id: node.id ?? "",
  name: node.name ?? "",
});

/** Every organization the caller can see, with just id and name (not the workspace lists the sidebar loads). */
export async function listOrganizationNames(): Promise<NamedItem[]> {
  const data = await read(OrganizationNames, {});
  return connectionNodes(data.organization).map(named);
}

/** An organization by id, or by name: exact first, then ignoring case when that is unambiguous. */
export async function resolveOrganization(idOrName: string): Promise<NamedItem | null> {
  const all = await listOrganizationNames();
  if (isOrgId(idOrName)) return all.find((org) => org.id === idOrName) ?? null;
  const exact = all.find((org) => org.name === idOrName);
  if (exact) return exact;
  const loose = all.filter((org) => org.name.toLowerCase() === String(idOrName).toLowerCase());
  return loose.length === 1 ? loose[0] : null;
}

const onlyOne = (found: NamedItem[]): NamedItem | null => (found.length === 1 ? found[0] : null);

export async function findWorkspaceByName(orgId: string, name: string): Promise<NamedItem | null> {
  if (name.includes("*")) return null;
  const data = await read(WorkspaceByName, { orgId, filter: `name==${quoteRsql(name)}` });
  return onlyOne(connectionNodes(connectionNodes(data.organization)[0]?.workspace).map(named));
}

export async function findProjectByName(orgId: string, name: string): Promise<NamedItem | null> {
  if (name.includes("*")) return null;
  const data = await read(ProjectByName, { orgId, filter: `name==${quoteRsql(name)}` });
  return onlyOne(connectionNodes(connectionNodes(data.organization)[0]?.project).map(named));
}

export type SearchHits = { projects: NamedItem[]; workspaces: NamedItem[] };

/** Projects and workspaces of one organization whose name contains the text, a few of each. */
export async function searchOrganization(orgId: string, text: string, limit = 6): Promise<SearchHits> {
  const value = containsFilter(text);
  if (!value) return { projects: [], workspaces: [] };
  const data = await read(SearchOrganization, { orgId, first: String(limit), filter: `name=ini=${value}` });
  const node = connectionNodes(data.organization)[0];
  return {
    projects: connectionNodes(node?.project).map(named),
    workspaces: connectionNodes(node?.workspace).map(named),
  };
}
