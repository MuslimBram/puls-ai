import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi, beforeAll } from "vitest";
import LeahStudio from "@/pages/LeahStudio";
import type { StudioBrief, StudioRecord } from "./studioProjects";
import i18n from "@/i18n";

beforeAll(async () => { await i18n.changeLanguage("sq"); });

const api = vi.hoisted(() => ({
  invoke: vi.fn(), save: vi.fn(), list: vi.fn(), get: vi.fn(),
}));
vi.mock("@/components/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "test-user" }, loading: false }) }));
vi.mock("@/contexts/WorkspaceContext", () => ({ useWorkspace: () => ({ workspace: { id: "test-workspace" }, loading: false }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: api.invoke } } }));
vi.mock("./studioProjects", async (original) => ({
  ...await original<typeof import("./studioProjects")>(),
  listStudioProjects: api.list, getStudioProject: api.get, saveStudioProject: api.save,
}));
vi.mock("./WebStudioPanel", () => ({
  WebStudioPanel: ({ value }: { value: Record<string, unknown> }) => <pre>{JSON.stringify(value)}</pre>,
}));

const draftValue: StudioBrief = { brief: "Faqe për librarinë e qytetit", clarification: "", value: { webSpec: { title: "Libraria" } } };
const baseline: StudioRecord = { id: "safe-test-project", kind: "website", title: "Libraria", current: draftValue, previous: [], version: 1, updated_at: "2026-12-15" };

beforeEach(() => {
  vi.resetAllMocks();
  api.list.mockResolvedValue([]);
  api.get.mockResolvedValue(baseline);
  api.invoke.mockResolvedValue({ data: { session_token: "fixture-session", role: "owner" }, error: null });
});

describe("LEAH Studio user flow", () => {
  it("asks for clarification, renders an editable draft, then saves it without another model call", async () => {
    api.invoke.mockImplementation(async (_name, options) => {
      if (options.body.action !== "studio_plan") return { data: { session_token: "fixture-session", role: "owner" } };
      return options.body.clarification ? { data: { plan: { type: "draft", title: "Libraria", patch: draftValue.value } } }
        : { data: { plan: { type: "question", question: "Cilët janë lexuesit?" } } };
    });
    api.save.mockImplementation(async (_workspace, _kind, _title, current) => ({ ...baseline, current }));
    render(<MemoryRouter initialEntries={["/leah/studio?new=website"]}><LeahStudio /></MemoryRouter>);
    const button = await screen.findByRole("button", { name: "Përgatit draft me LEAH" });
    fireEvent.change(screen.getByLabelText("Përshkrimi për LEAH"), { target: { value: draftValue.brief } });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    const answer = await screen.findByLabelText("LEAH pyet: Cilët janë lexuesit?");
    fireEvent.change(answer, { target: { value: "Fëmijët dhe prindërit" } });
    fireEvent.click(screen.getByRole("button", { name: "Vazhdo me përgjigjen" }));
    await screen.findByText("Drafti është gati për redaktim.");
    fireEvent.click(screen.getByRole("button", { name: "Ruaj projektin" }));
    await screen.findByText("U ruajt versioni 1.");
    expect(screen.getByRole("link", { name: /Libraria/ })).toBeInTheDocument();
    expect(api.invoke.mock.calls.filter((c) => c[0] === "leah-chat")).toHaveLength(2);
    expect(api.save.mock.calls[0][3]).toMatchObject({ clarification: "Fëmijët dhe prindërit", value: draftValue.value });
  });

  it("opens a saved version as an editable draft, without invoking generation", async () => {
    api.get.mockResolvedValue({ ...baseline, version: 2, previous: [{ title: "Titulli i vjetër", current: draftValue, version: 1, at: "2026-12-14" }] });
    render(<MemoryRouter initialEntries={["/leah/studio?project=safe-test-project"]}><LeahStudio /></MemoryRouter>);
    await screen.findByText("Faqe interneti · versioni 2");
    fireEvent.click(screen.getByText("v1 · Titulli i vjetër"));
    expect(screen.getByLabelText("Titulli i projektit")).toHaveValue("Titulli i vjetër");
    expect(api.invoke.mock.calls.filter((c) => c[0] === "leah-chat")).toHaveLength(0);
  });
});
