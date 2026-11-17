import { type AxiosResponse, CanceledError } from "axios";
import axiosInstance from "@/config/axiosConfig";
import { and, or } from "../rsqlFilter";
import { api, fields } from "../../generated/apiPaths";
import { ids, type Row } from "../fieldSelection";
import { isReady, type ApiQuery, type MaybeId, type RowsOf } from "../jsonApiReads";
import { axiosResponse } from "@/testUtils/fakeAxiosResponse";
import { ResponseShapeError } from "@/modules/api/responseShapeError";

// Names a member at compile time, so a missing one fails on the argument rather than yielding an unresolved type.
const memberOf = <T>(_value: T, name: keyof T & string): string => name;

// True only when A and B are the same type, so `any` or `unknown` fails it.
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

// Widens a literal to what a route parameter or a loading store hands a page.
const loaded = (id: MaybeId): MaybeId => id;

const ORG = { data: { type: "organization", id: "o", attributes: { name: "od" } } };

type OrganizationName = Row<ReturnType<typeof fields.organization<["name"]>>>;
type TagName = Row<ReturnType<typeof fields.tag<["name"]>>>;
type VcsType = Row<ReturnType<typeof fields.vcs<["vcsType"]>>>;

jest.mock("@/config/axiosConfig", () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

const get = jest.mocked(axiosInstance.get);

const respond = (document: unknown) => get.mockResolvedValue(axiosResponse({ data: document }));

describe("api", () => {
  beforeEach(() => get.mockReset());

  describe("url", () => {
    it("url of an org-scoped workspace item", () => {
      const query = api
        .organization("o")
        .workspace("w")
        .select("name", { vcs: ["vcsType"] });

      expect(query.url()).toBe("organization/o/workspace/w?include=vcs&fields[vcs]=vcsType&fields[workspace]=name,vcs");
    });

    it("url of a nested collection", () => {
      expect(api.organization("o").workspace("w").job().select("status").url()).toBe(
        "organization/o/workspace/w/job?fields[job]=status"
      );
    });

    it("url of a root item, a root collection and a to-one relationship", () => {
      expect(api.workspace("w").select("name").url()).toBe("workspace/w?fields[workspace]=name");
      expect(api.organization().select("name").url()).toBe("organization?fields[organization]=name");
      expect(api.workspace("w").vcs().select("vcsType").url()).toBe("workspace/w/vcs?fields[vcs]=vcsType");
    });

    it("selects with a fragment as with its arguments", () => {
      const fragment = fields.workspace("name", { vcs: ["vcsType"] });

      expect(api.workspace("w").select(fragment).url()).toBe(
        api
          .workspace("w")
          .select("name", { vcs: ["vcsType"] })
          .url()
      );
    });

    it("encodes ids into their path segment", () => {
      expect(api.workspace("a/b?c").select("name").url()).toBe("workspace/a%2Fb%3Fc?fields[workspace]=name");
    });

    it("encodes an id holding a lone surrogate without throwing", () => {
      const query = api.workspace("a\uD800").select("name");

      expect(query.url()).toBe("workspace/a%EF%BF%BD?fields[workspace]=name");
      expect(query.key()).toEqual(["workspace", "a\uFFFD", "fields[workspace]=name"]);
    });

    it("where encodes filter[primary]", () => {
      const query = api
        .organization("o")
        .workspace()
        .select("name")
        .where((w) => and(w.vcs.id.eq("v1"), or(w.name.contains("a b"), w.locked.eq(true))));

      expect(query.url()).toBe(
        "organization/o/workspace?fields[workspace]=name&filter[workspace]=" +
          encodeURIComponent("vcs.id=='v1';(name=='*a b*',locked=='true')")
      );
    });

    it("ands a second where onto the first", () => {
      const query = api
        .workspace()
        .select("name")
        .where((w) => w.name.eq("a"))
        .where((w) => w.locked.eq(false));

      expect(query.url()).toBe(
        "workspace?fields[workspace]=name&filter[workspace]=" + encodeURIComponent("locked=='false';name=='a'")
      );
    });

    it("wheres in any order share one url and key", () => {
      const names = api.workspace().select("name");
      const nameFirst = names.where((w) => w.name.eq("a")).where((w) => or(w.locked.eq(false), w.branch.eq("main")));
      const lockedFirst = names.where((w) => or(w.locked.eq(false), w.branch.eq("main"))).where((w) => w.name.eq("a"));

      expect(nameFirst.url()).toBe(lockedFirst.url());
      expect(nameFirst.key()).toStrictEqual(lockedFirst.key());
    });

    it("where refuses a selection that reaches the filtered type again", () => {
      const query = api
        .organization("o")
        .workspace()
        .select("name", { organization: [{ workspace: ids }] });

      expect(() => query.where((w) => w.name.eq("prod"))).toThrow(
        "where would also filter organization.workspace: Elide applies filter[workspace]"
      );
    });

    it("shares one cache key between selections of the same fields in another order", () => {
      expect(api.workspace().select("name", "locked").key()).toEqual(api.workspace().select("locked", "name").key());
    });

    it("throws at select when two include paths select one type differently", () => {
      expect(() =>
        api.workspace("w").select({ organization: ["name"], project: [{ organization: ["description"] }] })
      ).toThrow("Conflicting selections for organization");
    });
  });

  describe("key", () => {
    it("key of collection, item and to-one paths is their decoded segments", () => {
      expect(api.organization("o").tag().key()).toEqual(["organization", "o", "tag"]);
      expect(api.organization("o").tag("t").key()).toEqual(["organization", "o", "tag", "t"]);
      expect(api.workspace("w").vcs().key()).toEqual(["workspace", "w", "vcs"]);
    });

    it("key of a query is its path key plus the query string it sends", () => {
      const query = api.organization("o").tag().select("name");
      expect(query.key()).toEqual(["organization", "o", "tag", query.url().split("?")[1]]);
    });

    it("key decodes ids, so an id holding a slash stays one segment", () => {
      expect(api.organization("o").tag("a/b?c%").key()).toEqual(["organization", "o", "tag", "a/b?c%"]);
    });

    it("queries built separately have equal keys", () => {
      const build = () =>
        api
          .organization("o")
          .workspace("w")
          .select("name", { vcs: ["vcsType"] });
      expect(build().key()).toEqual(build().key());
    });

    it("where changes the key", () => {
      const tags = api.organization("o").tag().select("name");
      expect(tags.where((t) => t.name.eq("a")).key()).not.toEqual(tags.key());
    });

    it("a list path's key prefixes its queries' and its items' keys", () => {
      const prefix = api.organization("o").tag().key();
      expect(api.organization("o").tag().select("name").key().slice(0, prefix.length)).toEqual(prefix);
      expect(api.organization("o").tag("t").select("name").key().slice(0, prefix.length)).toEqual(prefix);
    });

    it("item and list queries fit the hook's query type", () => {
      const item: ApiQuery<unknown> = api.workspace("w").select("name");
      const list: ApiQuery<unknown> = api.organization("o").tag().select("name");
      expect([item, list]).toHaveLength(2);
    });
  });

  describe("ids not known yet", () => {
    it.each<[string, MaybeId]>([
      ["undefined", undefined],
      ["null", null],
      ["empty", ""],
    ])("a %s id makes a query that is not ready and is never sent", async (_, id) => {
      const query = api.organization("o").workspace(id).job().select("status");

      expect(isReady(query)).toBe(false);
      await expect(Promise.resolve(query)).rejects.toThrow(
        "No id yet for organization/o/workspace; narrow the query with isReady"
      );
      expect(get).not.toHaveBeenCalled();
    });

    it("an empty string typed as an id still never sends, and its key and url throw", () => {
      const query = api.workspace("").select("name");

      expect(isReady(query)).toBe(false);
      expect(() => query.key()).toThrow("No id yet for workspace");
      expect(() => query.url()).toThrow("No id yet for workspace");
      expect(() => api.organization("").tag().key()).toThrow("No id yet for organization");
    });

    it("names the first path that lacked an id", async () => {
      const query = api.organization(undefined).workspace(undefined).select("name");

      await expect(Promise.resolve(query)).rejects.toThrow("No id yet for organization;");
    });

    it("an explicit undefined reads one resource, never the collection", () => {
      expect(isReady(api.organization(undefined).select("name"))).toBe(false);
      expect(isReady(api.workspace("w").vcs(undefined).select("vcsType"))).toBe(false);
      expect(api.organization().select("name").url()).toBe("organization?fields[organization]=name");
    });

    it("a query that may lack an id has no key or url and is not awaitable until narrowed", async () => {
      respond(ORG);
      const id = loaded("o");
      const query = api.organization(id).select("name");
      const unnarrowed = async (): Promise<void> => {
        // @ts-expect-error nor can it be awaited
        await query;
        // @ts-expect-error nor handed a callback
        await query.then(() => 1);
      };

      // @ts-expect-error a query that may lack an id has no key
      expect((): unknown => query.key).not.toThrow();
      // @ts-expect-error nor a path
      expect((): unknown => api.organization(id).tag().key).not.toThrow();
      expect(unnarrowed).toBeInstanceOf(Function);
      expect(memberOf(query.signal(new AbortController().signal), "signal")).toBe("signal");

      if (!isReady(query)) {
        throw new Error("expected the id to be present");
      }
      const row: { id: string; name: string } = await query;
      expect(row).toStrictEqual({ id: "o", name: "od" });
      expect(query.key()).toEqual(["organization", "o", query.url().split("?")[1]]);
    });

    it("Promise.all takes a query that lacks an id with no cast, typed never, and rejects", async () => {
      const query = api.organization(loaded(undefined)).select("name");
      const all = Promise.all([query]);
      const typed: Equal<Awaited<typeof all>, [never]> = true;

      expect(typed).toBe(true);
      await expect(all).rejects.toThrow("No id yet for organization");
      expect(get).not.toHaveBeenCalled();
    });

    it("isReady narrows a path to one with a key, and refuses a path that lacks an id", () => {
      const missing = api.organization(loaded(undefined)).tag();
      const present = api.organization(loaded("o")).tag();
      const item = api.organization(loaded("o")).workspace("w").vcs();

      expect(isReady(missing)).toBe(false);
      expect(isReady(missing.select("name"))).toBe(false);
      expect(isReady(api.workspace("w").vcs(undefined))).toBe(false);
      if (!isReady(present) || !isReady(item)) {
        throw new Error("expected the ids to be present");
      }
      expect(present.key()).toEqual(["organization", "o", "tag"]);
      expect(item.key()).toEqual(["organization", "o", "workspace", "w", "vcs"]);
    });

    it("a narrowed query stays ready through signal and where", async () => {
      respond(ORG);
      const item = api.organization(loaded("o")).select("name");
      const list = api.organization(loaded("o")).tag().select("name");
      if (!isReady(item) || !isReady(list)) {
        throw new Error("expected the ids to be present");
      }
      const signal = new AbortController().signal;

      const row = await item.signal(signal);
      const signalled = list.signal(signal);
      const filtered = list.where((t) => t.name.eq("a"));
      const filteredSignalled = filtered.signal(signal);
      const checks: [
        Equal<typeof row, OrganizationName>,
        Equal<Awaited<typeof list>, TagName[]>,
        Equal<Awaited<typeof signalled>, TagName[]>,
        Equal<Awaited<typeof filtered>, TagName[]>,
        Equal<Awaited<typeof filteredSignalled>, TagName[]>,
      ] = [true, true, true, true, true];

      expect(checks).toEqual([true, true, true, true, true]);
      expect(row).toStrictEqual({ id: "o", name: "od" });
      expect(filtered.key()).toEqual(["organization", "o", "tag", filtered.url().split("?")[1]]);
      expect(filteredSignalled.url()).toBe(filtered.url());
      expect(signalled.url()).toBe("organization/o/tag?fields[tag]=name");
    });

    it("a list that may lack an id still takes where, and stays not awaitable", () => {
      const query = api
        .organization(loaded(undefined))
        .workspace()
        .select("name")
        .where((w) => w.name.eq("a"));
      const unnarrowed = async (): Promise<void> => {
        // @ts-expect-error not awaitable until narrowed
        await query;
      };

      expect(unnarrowed).toBeInstanceOf(Function);
      expect(isReady(query)).toBe(false);
    });
  });

  it("builders are immutable", () => {
    const base = api.organization("o").workspace();
    const names = base.select("name");
    const branches = base.select("branch");
    const filtered = names.where((w) => w.name.eq("x"));
    const signalled = names.signal(new AbortController().signal);

    expect(names.url()).toBe("organization/o/workspace?fields[workspace]=name");
    expect(branches.url()).toBe("organization/o/workspace?fields[workspace]=branch");
    expect(filtered.url()).not.toBe(names.url());
    expect(signalled.url()).toBe(names.url());
  });

  describe("awaiting", () => {
    it("awaiting sends exactly one GET and returns rows", async () => {
      respond({
        data: [
          { type: "job", id: "1", attributes: { status: "completed" } },
          { type: "job", id: "2", attributes: { status: "running" } },
        ],
      });

      const rows = await api.organization("o").workspace("w").job().select("status");

      expect(get).toHaveBeenCalledTimes(1);
      expect(get).toHaveBeenCalledWith("organization/o/workspace/w/job?fields[job]=status", { signal: undefined });
      expect(rows).toStrictEqual([
        { id: "1", status: "completed" },
        { id: "2", status: "running" },
      ]);
    });

    it("resolves an item to one flat row", async () => {
      respond({
        data: {
          type: "workspace",
          id: "w",
          attributes: { name: "infra" },
          relationships: { vcs: { data: { id: "v" } } },
        },
        included: [{ type: "vcs", id: "v", attributes: { vcsType: "GITHUB" } }],
      });

      const ws = await api.workspace("w").select("name", { vcs: ["vcsType"] });

      expect(ws).toStrictEqual({ id: "w", name: "infra", vcs: { id: "v", vcsType: "GITHUB" } });
    });

    it("resolves a query returned from an async function", async () => {
      respond(ORG);
      const load = async () => api.organization("o").select("name");

      expect(await load()).toStrictEqual({ id: "o", name: "od" });
      expect(get).toHaveBeenCalledTimes(1);
    });

    it("awaiting one query again reuses its GET", async () => {
      respond(ORG);
      const query = api.organization("o").select("name");

      const [first, second] = await Promise.all([query, query]);

      expect(await query).toBe(first);
      expect(second).toBe(first);
      expect(get).toHaveBeenCalledTimes(1);
    });

    it("signal and where make a query that sends its own GET", async () => {
      respond({ data: [] });
      const query = api.workspace().select("name");
      await query;

      await query.signal(new AbortController().signal);
      await query.where((w) => w.name.eq("a"));

      expect(get).toHaveBeenCalledTimes(3);
    });

    it("propagates request errors", async () => {
      get.mockRejectedValue(new Error("boom"));

      await expect(api.workspace("w").select("name")).rejects.toThrow("boom");
    });

    it("a rejected GET stays rejected for that query, and signal makes a query that sends again", async () => {
      get.mockRejectedValueOnce(new Error("boom"));
      respond(ORG);
      const query = api.organization("o").select("name");

      await expect(query).rejects.toThrow("boom");
      await expect(query).rejects.toThrow("boom");
      expect(get).toHaveBeenCalledTimes(1);
      await expect(query.signal(new AbortController().signal)).resolves.toStrictEqual({ id: "o", name: "od" });
      expect(get).toHaveBeenCalledTimes(2);
    });

    it("sends nothing until awaited, and paths are not thenable", async () => {
      const path = api.workspace("w");
      api.workspace("w").select("name");

      expect(get).not.toHaveBeenCalled();
      expect("then" in path).toBe(false);
      expect("then" in api.workspace()).toBe(false);
      expect(await path).toBe(path);
    });

    it("resolves an optional to-one that points at nothing to null", async () => {
      respond({ data: null });

      await expect(api.workspace("w").vcs().select("vcsType")).resolves.toBeNull();
    });

    it("rejects when a required path yields no resource", async () => {
      respond({ data: null });

      await expect(api.workspace("w").select("name")).rejects.toThrow(new Error("workspace/w returned no resource"));
    });

    // Elide drops a related resource the reader can't read, so a NOT NULL to-one can still come back empty.
    it("names the likely cause when a required to-one yields no resource", async () => {
      respond({ data: null });

      await expect(api.workspace("w").organization().select("name")).rejects.toThrow(
        new Error("workspace/w/organization returned no resource; the reader may not be allowed to read it")
      );
    });

    // Elide answers a to-one by id it can't find, or won't show the reader, with 404, so empty there is a broken contract.
    it("rejects when a to-one read by id yields no resource, required or optional", async () => {
      respond({ data: null });

      await expect(api.workspace("w").organization("o").select("name")).rejects.toThrow(
        new Error("workspace/w/organization/o returned no resource")
      );
      await expect(api.workspace("w").vcs("v").select("vcsType")).rejects.toThrow(
        new Error("workspace/w/vcs/v returned no resource")
      );
    });

    it("rejects a list read answered with one resource, and an item read answered with a list", async () => {
      respond({ data: { type: "job", id: "1", attributes: { status: "completed" } } });
      await expect(api.workspace("w").job().select("status")).rejects.toThrow("Expected a list of job");

      respond({ data: [{ type: "workspace", id: "w", attributes: { name: "infra" } }] });
      await expect(api.workspace("w").select("name")).rejects.toThrow("Expected one workspace, got a list");
    });

    it("rejects a body that is not a JSON:API document", async () => {
      respond("<html>Bad gateway</html>");
      await expect(api.workspace("w").select("name")).rejects.toThrow("Expected a JSON:API document");
      respond("<html>Bad gateway</html>");
      await expect(api.workspace("w").select("name")).rejects.toThrow(ResponseShapeError);

      respond({ data: [{ type: "job", attributes: { status: "completed" } }] });
      await expect(api.workspace("w").job().select("status")).rejects.toThrow("Expected a JSON:API document");
    });

    it("reads a lone relationship object as a selection entry, not a fragment", () => {
      expect(
        api
          .workspace("w")
          .select({ vcs: ["vcsType"] })
          .url()
      ).toBe("workspace/w?include=vcs&fields[vcs]=vcsType&fields[workspace]=vcs");
    });

    it("ends the path at a to-one relationship", () => {
      expect(Object.keys(api.workspace("w").vcs())).toEqual(["key", "select"]);
      expect(Object.keys(api.workspace("w"))).toContain("vcs");
    });

    it("continues a path through a to-one relationship by id", () => {
      expect(Object.keys(api.organization("o").workspace("w").webhook("h"))).toContain("events");
      expect(api.organization("o").workspace("w").webhook("h").select("remoteHookId").url()).toBe(
        "organization/o/workspace/w/webhook/h?fields[webhook]=remoteHookId"
      );
      expect(api.organization("o").workspace("w").webhook("h").events().select("priority").url()).toBe(
        "organization/o/workspace/w/webhook/h/events?fields[webhook_event]=priority"
      );
      // Only the to-one with an id continues: without one the path ends.
      expect(Object.keys(api.organization("o").workspace("w").webhook())).toEqual(["key", "select"]);
    });
  });

  it("signal is passed through and abort rejects", async () => {
    let resolveLate: (value: AxiosResponse<unknown>) => void = () => undefined;
    get.mockImplementation((_url, config) => {
      const signal = config?.signal;
      if (!(signal instanceof AbortSignal)) {
        throw new Error("Expected the request to carry an AbortSignal");
      }
      return new Promise<AxiosResponse<unknown>>((resolve, reject) => {
        resolveLate = resolve;
        signal.addEventListener("abort", () => reject(new CanceledError()));
      });
    });
    const controller = new AbortController();

    const pending = api.workspace().select("name").signal(controller.signal).then();
    expect(get).toHaveBeenCalledWith("workspace?fields[workspace]=name", { signal: controller.signal });
    controller.abort();
    resolveLate(axiosResponse({ data: { data: [{ type: "workspace", id: "w", attributes: { name: "late" } }] } }));

    await expect(pending).rejects.toBeInstanceOf(CanceledError);
  });

  describe("types", () => {
    const run = async () => {
      const ws = await api.workspace("w").select("name", { vcs: ["vcsType"], organization: ["name"] });
      const name: string = ws.name;
      const orgName: string | undefined = ws.organization?.name;
      // @ts-expect-error vcs is an optional to-one
      const vcsType: string = ws.vcs.vcsType;
      // @ts-expect-error branch was not selected
      expect(ws.branch).toBeUndefined();

      const jobs = await api.workspace("w").job().select("status");
      const statuses: string[] = jobs.map((job) => job.status);

      const vcs = await api.workspace("w").vcs().select("vcsType");
      // @ts-expect-error a workspace may have no vcs, so the to-one path may resolve null
      expect(vcs.vcsType).toBeDefined();
      const organization = await api.workspace("w").organization().select("name");
      const required: string = organization.name;

      const hook = await api.organization("o").workspace("w").webhook("h").select("remoteHookId");
      // A to-one by id is never null: Elide answers an id it can't find with 404.
      const remoteHookId: string | null = hook.remoteHookId;
      const byIdVcs = await api.workspace("w").vcs("v").select("vcsType");
      const byIdVcsType: string = byIdVcs.id;
      const triggers = await api.organization("o").workspace("w").webhook("h").events().select("priority");
      const priorities: number[] = triggers.map((trigger) => trigger.priority);

      const item = api.workspace("w").select("name");
      // @ts-expect-error an item has no where
      memberOf(item, "where");
      const selectedList = api.workspace().select("name");
      // @ts-expect-error select is allowed once
      memberOf(selectedList, "select");

      const unselected = await api.workspace("w");
      // @ts-expect-error nothing was selected, so there are no fields to read
      expect(unselected.name).toBeUndefined();

      const orgWorkspace = api.organization("o").workspace("w");
      // @ts-expect-error bogus is not a workspace relationship
      memberOf(orgWorkspace, "bogus");
      // @ts-expect-error job is reachable only through a parent
      memberOf(api, "job");
      // a to-one relationship continues through its id
      api.workspace("w").vcs("v");
      // @ts-expect-error not a job attribute
      api.workspace("w").job().select("name");
      // @ts-expect-error a fragment of another type
      api.workspace("w").select(fields.organization("name"));
      const vcsPath = api.workspace("w").vcs();
      // @ts-expect-error Elide cannot continue a path after a to-one segment
      memberOf(vcsPath, "workspace");
      const organizationPath = api.workspace("w").organization();
      // @ts-expect-error Elide cannot continue a path after a to-one segment, even a required one
      memberOf(organizationPath, "workspace");
      // @ts-expect-error an empty selection asks for nothing
      api.workspace("w").select();
      // @ts-expect-error an empty selection asks for nothing
      api.workspace().select();
      // @ts-expect-error an empty fragment asks for nothing
      fields.workspace();

      return [name, orgName, vcsType, statuses, required, priorities, remoteHookId, byIdVcsType];
    };

    it("a point-free map over ids builds item paths, typed as items that may lack an id", () => {
      const query = ["o"].map(api.organization)[0].select("name");
      const vcs = ["v"].map(api.workspace("w").vcs)[0].select("vcsType");
      const checks: [Equal<RowsOf<typeof query>, OrganizationName>, Equal<RowsOf<typeof vcs>, VcsType>] = [true, true];

      // @ts-expect-error an item query has no where
      memberOf(query, "where");
      // @ts-expect-error nor is it ready before narrowing, as the map's callback would also take a missing id
      memberOf(query, "key");
      expect(checks).toEqual([true, true]);
      expect(isReady(vcs)).toBe(true);
      expect("where" in query).toBe(false);
      if (!isReady(query)) {
        throw new Error("expected the id to be present");
      }
      expect(query.url()).toBe("organization/o?fields[organization]=name");
    });

    it("a direct call picks the collection, a ready item or a maybe item by its argument", () => {
      const maybe = loaded("o");
      const collection = api.organization().select("name");
      const ready = api.organization("o").select("name");
      const unknownId = api.organization(maybe).select("name");
      const terminal = api.workspace("w").vcs().select("vcsType");
      const checks: [
        Equal<Awaited<typeof collection>, OrganizationName[]>,
        Equal<Awaited<typeof ready>, OrganizationName>,
        Equal<RowsOf<typeof unknownId>, OrganizationName>,
        Equal<Awaited<typeof terminal>, VcsType | null>,
      ] = [true, true, true, true];

      expect(memberOf(collection, "where")).toBe("where");
      expect([ready.url(), terminal.url()]).toEqual([
        "organization/o?fields[organization]=name",
        "workspace/w/vcs?fields[vcs]=vcsType",
      ]);
      // @ts-expect-error a query that may lack an id has no key
      memberOf(unknownId, "key");
      expect(checks).toEqual([true, true, true, true]);
    });

    it("type-checks call sites (compile-time only)", () => {
      expect(run).toBeDefined();
    });

    it("Row reads a query's row, for items and lists alike", () => {
      const item = api.workspace("w").select("name", { vcs: ["vcsType"] });
      const list = api
        .workspace()
        .select("name", { vcs: ["vcsType"] })
        .where((w) => w.name.eq("a"));
      const fromItem: Row<typeof item> = { id: "w", name: "infra", vcs: null };
      const fromList: Row<typeof list> = fromItem;
      const fromFragment: Row<ReturnType<typeof fields.workspace<["name", { vcs: ["vcsType"] }]>>> = fromList;
      // @ts-expect-error branch was not selected
      const branch: Row<typeof item> = { id: "w", name: "infra", vcs: null, branch: "main" };

      expect([item.url(), list.url(), fromFragment, branch]).toHaveLength(4);
    });
  });
});
