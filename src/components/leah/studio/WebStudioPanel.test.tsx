import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi, beforeAll } from "vitest";
import { WebStudioPanel } from "./WebStudioPanel";
import WebStudioPublic from "../../../pages/WebStudioPublic";
import { expoSource, readWebSpec } from "./webStudioSpec";
import i18n from "@/i18n";

beforeAll(async () => { await i18n.changeLanguage("sq"); });

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/contexts/WorkspaceContext", () => ({ useWorkspace: () => ({ workspace: { id: "test-workspace" } }) }));
const slug = "0123456789abcdef0123456789abcdef";
const spec = { title: "LEAH provë", summary: "<script>not code</script>", sections: [], items: ["Detyrë"], accent: "#395678" };

describe("LEAH website and app studio", () => {
  beforeEach(() => { rpc.mockReset(); window.localStorage.clear(); });
  it("publishes only after confirmation and can revoke the same public link", async () => {
    rpc.mockImplementation(async (_method, args) => ({ data: args.p_action === "publish" ? { published: true, slug, version: 1 } : { published: false }, error: null }));
    render(<WebStudioPanel kind="website" value={{ webSpec: spec, draftOnly: "private" }} projectId="test-project" onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Publiko në internet" }));
    expect(rpc.mock.calls.map(([, args]) => args.p_action)).not.toContain("publish");
    fireEvent.click(screen.getByRole("button", { name: "Konfirmo" }));
    expect(await screen.findByRole("link", { name: "Hap faqen publike" })).toHaveAttribute("href", "/leah-site/" + slug);
    expect(rpc).toHaveBeenCalledWith("leah_studio_manage_publication", expect.objectContaining({
      p_action: "publish", p_kind: "website", p_project: "test-project", p_workspace: "test-workspace", p_spec: expect.objectContaining(spec),
    }));
    fireEvent.click(screen.getByRole("button", { name: "Hiq nga publikimi" }));
    fireEvent.click(screen.getByRole("button", { name: "Konfirmo" }));
    await waitFor(() => expect(screen.queryByRole("link", { name: "Hap faqen publike" })).not.toBeInTheDocument());
  });
  it("fetches a public snapshot, renders markup as text, and persists genuine checklist state", async () => {
    rpc.mockResolvedValue({ error: null, data: { kind: "webapp", version: 3, spec } });
    const page = () => render(<MemoryRouter initialEntries={["/leah-site/" + slug]}>
      <Routes><Route path="/leah-site/:slug" element={<WebStudioPublic />} /></Routes>
    </MemoryRouter>);
    const first = page();
    expect((await screen.findAllByText("<script>not code</script>")).length).toBeGreaterThan(0);
    expect(first.container.querySelector("script")).toBeNull();
    expect(rpc).toHaveBeenCalledWith("leah_studio_public_read", { p_slug: slug });
    fireEvent.click(screen.getByRole("checkbox", { name: "Detyrë" }));
    expect(screen.getByRole("checkbox", { name: "Detyrë" })).toBeChecked();
    first.unmount();
    page();
    expect(await screen.findByRole("checkbox", { name: "Detyrë" })).toBeChecked();
  });
  it("keeps unlisted URLs unpublished", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    render(<MemoryRouter initialEntries={["/leah-site/" + slug]}><Routes>
      <Route path="/leah-site/:slug" element={<WebStudioPublic />} />
    </Routes></MemoryRouter>);
    expect(await screen.findByText("Kjo faqe nuk është e publikuar.")).toBeVisible();
  });
  it("generates native Expo source from bounded data without interpolating executable user code", () => {
    const title = '"; throw new Error("not JS"); //';
    const normalized = readWebSpec({ title, accent: "url(evil)", items: Array.from({ length: 20 }, () => "A") });
    expect(normalized.accent).toBe("#4f46e5");
    expect(normalized.items.length).toBe(12);
    expect(expoSource(normalized)).toContain(JSON.stringify(title));
    expect(expoSource(normalized)).toContain("from 'react-native'");
  });
  it("keeps professional hero and section fields bounded and renders them as text", () => {
    const normalized = readWebSpec({
      title: "Studio", badge: "Partneri juaj digjital", primaryCta: "Fillo projektin", secondaryCta: "Shiko punën",
      footer: "Një hap i qartë drejt projektit tuaj.", sections: [{ eyebrow: "Shërbimet", heading: "Zgjidhje të qarta", body: "Përshkrim", bullets: Array(10).fill("Pikë konkrete") }],
    });
    expect(normalized.sections[0].bullets).toHaveLength(5);
    render(<WebStudioPanel kind="website" value={{ webSpec: normalized }} onChange={() => {}} />);
    expect(screen.getAllByText("Fillo projektin").length).toBeGreaterThan(1);
    expect(screen.getByText("Partneri juaj digjital")).toBeInTheDocument();
  });
});

describe("sections are collapsed and open one at a time", () => {
  it("shows a section's fields only after its button is pressed", () => {
    const value = { webSpec: { title: "T", summary: "S", accent: "#395678", sections: [{ eyebrow: "", heading: "Njëra", body: "Teksti një", bullets: [] }, { eyebrow: "", heading: "Tjetra", body: "Teksti dy", bullets: [] }], items: [] } };
    render(<WebStudioPanel kind="website" value={value} onChange={() => {}} />);
    expect(screen.queryByDisplayValue("Teksti një")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Hap seksionin 1" }));
    expect(screen.getByDisplayValue("Teksti një")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hap seksionin 2" }));
    expect(screen.queryByDisplayValue("Teksti një")).toBeNull();
    expect(screen.getByDisplayValue("Teksti dy")).toBeInTheDocument();
  });
});
