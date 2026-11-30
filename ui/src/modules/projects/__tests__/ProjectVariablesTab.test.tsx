import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import projectService from "../projectService";
import ProjectVariablesTab from "../ProjectVariablesTab";

jest.mock("../projectService", () => ({
  __esModule: true,
  default: {
    listCollectionsForProject: jest.fn(),
    attachCollectionToProject: jest.fn(),
    detachCollectionFromProject: jest.fn(),
  },
}));

const list = jest.mocked(projectService.listCollectionsForProject);
const attach = jest.mocked(projectService.attachCollectionToProject);

const collections = [
  { id: "c1", name: "Shared tags", priority: 10, variableCount: 3, referenceId: "r1" },
  { id: "c2", name: "Unattached", priority: 5, variableCount: 1 },
];

describe("ProjectVariablesTab", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    list.mockResolvedValue({ isError: false, responseCode: 200, data: collections });
  });

  it("lists only the collections attached to the project", async () => {
    render(
      <MemoryRouter>
        <ProjectVariablesTab orgid="org" projectId="p1" canManage />
      </MemoryRouter>
    );

    expect(await screen.findByText("Shared tags")).toBeInTheDocument();
    expect(screen.queryByText("Unattached")).not.toBeInTheDocument();
  });

  it("links to creating a collection when the person can manage them", async () => {
    render(
      <MemoryRouter>
        <ProjectVariablesTab orgid="org" projectId="p1" canManage />
      </MemoryRouter>
    );

    expect(await screen.findByRole("link", { name: "Create a collection" })).toHaveAttribute(
      "href",
      "/organizations/org/settings/collection/new"
    );
  });

  it("attaches a collection that is not yet attached", async () => {
    attach.mockResolvedValue(undefined);
    render(
      <MemoryRouter>
        <ProjectVariablesTab orgid="org" projectId="p1" canManage />
      </MemoryRouter>
    );
    await screen.findByText("Shared tags");

    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Collection to attach" }));
    fireEvent.click(await screen.findByText("Unattached"));
    fireEvent.click(screen.getByRole("button", { name: "Attach" }));

    await waitFor(() => expect(attach).toHaveBeenCalledWith("org", "p1", "c2"));
  });

  it("sends one attach however many times the button is pressed", async () => {
    let finish: () => void = () => undefined;
    attach.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    render(
      <MemoryRouter>
        <ProjectVariablesTab orgid="org" projectId="p1" canManage />
      </MemoryRouter>
    );
    await screen.findByText("Shared tags");

    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Collection to attach" }));
    fireEvent.click(await screen.findByText("Unattached"));
    const attachButton = screen.getByRole("button", { name: "Attach" });
    fireEvent.click(attachButton);
    fireEvent.click(attachButton);
    finish();

    await waitFor(() => expect(attach).toHaveBeenCalledTimes(1));
  });

  it("shows the attach control disabled, and no detach, without permission", async () => {
    render(
      <MemoryRouter>
        <ProjectVariablesTab orgid="org" projectId="p1" canManage={false} />
      </MemoryRouter>
    );
    await screen.findByText("Shared tags");

    expect(screen.getByRole("combobox", { name: "Collection to attach" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Attach" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "View collections" })).toHaveAttribute(
      "href",
      "/organizations/org/settings/collection"
    );
    expect(screen.queryByText("Detach")).not.toBeInTheDocument();
  });

  it("shows an error when the collections cannot be loaded", async () => {
    list.mockResolvedValue({ isError: true, responseCode: 200, error: { message: "boom" } });
    render(
      <MemoryRouter>
        <ProjectVariablesTab orgid="org" projectId="p1" canManage />
      </MemoryRouter>
    );

    expect(await screen.findByText("boom")).toBeInTheDocument();
  });
});
