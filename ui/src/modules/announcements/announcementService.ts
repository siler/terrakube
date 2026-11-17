import axios from "axios";
import { apiUrl } from "@/config/apiUrls";
import axiosInstance, { axiosAuxiliary } from "@/config/axiosConfig";
import type { ApiDocument } from "@/domain/api/flattenDocument";
import { parseApiDocument } from "@/domain/api/parseDocument";
import {
  AnnouncementScheduleType as AnnouncementScheduleTypeValues,
  AnnouncementScope as AnnouncementScopeValues,
  AnnouncementSeverity as AnnouncementSeverityValues,
} from "@/domain/generated/apiResources";
import { ResponseShapeError } from "@/modules/api/responseShapeError";
import { isOneOf, isRecord, stringOrUndefined } from "@/modules/utils/typeGuards";
import type { AnnouncementItem, AnnouncementPayload, PublicAnnouncementItem } from "./types";

const JSON_API_HEADERS = {
  "Content-Type": "application/vnd.api+json",
};

type JsonApiResource = Exclude<ApiDocument["data"], null | unknown[]>;

const SEVERITIES = Object.values(AnnouncementSeverityValues);
const SCOPES = Object.values(AnnouncementScopeValues);
const SCHEDULE_TYPES = Object.values(AnnouncementScheduleTypeValues);

const stringOrNull = (value: unknown): string | null => stringOrUndefined(value) ?? null;

function parseServerTimeMs(headers: unknown, bodyServerTime?: string | null): number {
  const headerVal = isRecord(headers) ? headers["x-server-time"] : undefined;
  if (typeof headerVal === "string" && headerVal) {
    const parsed = Date.parse(headerVal);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  if (typeof bodyServerTime === "string" && bodyServerTime) {
    const parsed = Date.parse(bodyServerTime);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return Date.now();
}

function mapJsonApiAnnouncement(resource: JsonApiResource, orgNamesById: Record<string, string>): AnnouncementItem {
  const attrs = resource.attributes ?? {};
  const orgRel = resource.relationships?.organization?.data;
  const organizationId = (Array.isArray(orgRel) ? undefined : orgRel?.id) ?? null;

  return {
    id: resource.id,
    title: String(attrs.title ?? ""),
    message: String(attrs.message ?? ""),
    severity: isOneOf(SEVERITIES, attrs.severity) ? attrs.severity : "INFO",
    scope: isOneOf(SCOPES, attrs.scope) ? attrs.scope : "ORGANIZATION",
    scheduleType: isOneOf(SCHEDULE_TYPES, attrs.scheduleType) ? attrs.scheduleType : "IMMEDIATE",
    organizationId,
    organizationName: organizationId ? orgNamesById[organizationId] : undefined,
    startsAt: stringOrNull(attrs.startsAt),
    endsAt: stringOrNull(attrs.endsAt),
    active: attrs.active !== false,
    dismissible: attrs.dismissible !== false,
    displayOnLogin: Boolean(attrs.displayOnLogin),
    createdDate: stringOrNull(attrs.createdDate),
    updatedDate: stringOrNull(attrs.updatedDate),
    createdBy: stringOrNull(attrs.createdBy),
    updatedBy: stringOrNull(attrs.updatedBy),
  };
}

function mapIncludedOrganizations(included: ApiDocument["included"]): Record<string, string> {
  const map: Record<string, string> = {};
  if (!Array.isArray(included)) {
    return map;
  }
  for (const item of included) {
    if (item.type === "organization" && item.id) {
      map[item.id] = String(item.attributes?.name ?? item.id);
    }
  }
  return map;
}

function mapAnnouncementList(body: unknown): AnnouncementItem[] {
  const document = parseApiDocument(body);
  const orgNames = mapIncludedOrganizations(document.included);
  const rawItems = Array.isArray(document.data) ? document.data : [];
  return rawItems.map((item) => mapJsonApiAnnouncement(item, orgNames));
}

export async function fetchPublicLoginAnnouncements(): Promise<{
  announcements: PublicAnnouncementItem[];
  serverTimeMs: number;
}> {
  const response = await axios.get<{
    serverTime?: string;
    announcements?: PublicAnnouncementItem[];
  }>(apiUrl("/public/v1/announcements"));
  const data = response.data ?? {};
  return {
    announcements: Array.isArray(data.announcements) ? data.announcements : [],
    serverTimeMs: parseServerTimeMs(response.headers, data.serverTime ?? null),
  };
}

export async function fetchAnnouncementsForBanner(orgId: string | null): Promise<{
  announcements: AnnouncementItem[];
  serverTimeMs: number;
}> {
  const filter = orgId ? `active==true;(scope==GLOBAL,organization.id==${orgId})` : "active==true;scope==GLOBAL";
  const response = await axiosAuxiliary.get<unknown>("announcement", {
    auxClass: "announcements",
    params: {
      include: "organization",
      "filter[announcement]": filter,
    },
  });
  const mapped = mapAnnouncementList(response.data).filter(
    (item) => item.scope === "GLOBAL" || (orgId !== null && item.organizationId === orgId)
  );

  return {
    announcements: mapped,
    serverTimeMs: parseServerTimeMs(response.headers),
  };
}

export async function listOrgAnnouncements(orgId: string): Promise<AnnouncementItem[]> {
  const response = await axiosInstance.get<unknown>(
    `announcement?include=organization&filter[announcement]=scope==ORGANIZATION;organization.id==${orgId}`
  );
  return mapAnnouncementList(response.data);
}

export async function listAllAnnouncements(): Promise<AnnouncementItem[]> {
  const response = await axiosInstance.get<unknown>("announcement?include=organization");
  return mapAnnouncementList(response.data);
}

export async function createAnnouncement(payload: AnnouncementPayload): Promise<AnnouncementItem> {
  const isOrgScoped = payload.scope === "ORGANIZATION";
  const attributes: Record<string, unknown> = {
    title: payload.title.trim(),
    message: payload.message,
    severity: payload.severity,
    scope: payload.scope,
    scheduleType: payload.scheduleType,
    startsAt: payload.startsAt,
    endsAt: payload.endsAt,
    active: payload.active,
    dismissible: payload.dismissible,
    displayOnLogin: isOrgScoped ? false : payload.displayOnLogin,
  };

  const body: Record<string, unknown> = {
    data: {
      type: "announcement",
      attributes,
      ...(isOrgScoped && payload.organizationId
        ? {
            relationships: {
              organization: {
                data: { type: "organization", id: payload.organizationId },
              },
            },
          }
        : {}),
    },
  };

  const endpoint =
    isOrgScoped && payload.organizationId ? `organization/${payload.organizationId}/announcement` : "announcement";
  const response = await axiosInstance.post<unknown>(endpoint, body, { headers: JSON_API_HEADERS });
  const created = parseApiDocument(response.data).data;
  if (created === null || Array.isArray(created)) {
    throw new ResponseShapeError("Expected the created announcement in the response");
  }
  return mapJsonApiAnnouncement(created, {});
}

export async function updateAnnouncement(
  id: string,
  payload: Partial<AnnouncementPayload>,
  options: {
    isSuperUser?: boolean;
    includeScopeAndOrg?: boolean;
  } = {}
): Promise<void> {
  const attributes: Record<string, unknown> = {};
  if (payload.title !== undefined) attributes.title = payload.title.trim();
  if (payload.message !== undefined) attributes.message = payload.message;
  if (payload.severity !== undefined) attributes.severity = payload.severity;
  if (payload.scheduleType !== undefined) attributes.scheduleType = payload.scheduleType;
  if (payload.startsAt !== undefined) attributes.startsAt = payload.startsAt;
  if (payload.endsAt !== undefined) attributes.endsAt = payload.endsAt;
  if (payload.active !== undefined) attributes.active = payload.active;
  if (payload.dismissible !== undefined) attributes.dismissible = payload.dismissible;
  if (payload.displayOnLogin !== undefined) {
    attributes.displayOnLogin = payload.scope === "ORGANIZATION" ? false : payload.displayOnLogin;
  }

  let relationships: Record<string, unknown> | undefined;
  // Never include superuser-only fields (`scope`, `organization`) for non-superusers on PATCH.
  if (options.isSuperUser && options.includeScopeAndOrg) {
    if (payload.scope !== undefined) {
      attributes.scope = payload.scope;
    }
    if (payload.scope === "GLOBAL") {
      relationships = { organization: { data: null } };
    } else if (payload.scope === "ORGANIZATION" && payload.organizationId) {
      relationships = {
        organization: { data: { type: "organization", id: payload.organizationId } },
      };
    }
  }

  await axiosInstance.patch(
    `announcement/${id}`,
    {
      data: {
        type: "announcement",
        id,
        attributes,
        ...(relationships ? { relationships } : {}),
      },
    },
    { headers: JSON_API_HEADERS }
  );
}

export async function deleteAnnouncement(id: string): Promise<void> {
  await axiosInstance.delete(`announcement/${id}`);
}
