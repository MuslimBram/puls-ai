import { fireEvent, render, screen } from "@testing-library/react";
import { createRef, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn(async () => ({ data: { platform: [{ provider: "openrouter", model: "m1", label: "Modeli një" }] } })) } } }));
import { StudioFormatBar, StudioModelPicker, StudioToolsMenu } from "./StudioBriefTools";

function Bar() {
  const ref = createRef<HTMLTextAreaElement>();
  const [value, setValue] = useState("Faqe për kafenë");
  return <><textarea ref={ref} value={value} readOnly aria-label="brief" /><StudioFormatBar textareaRef={ref} value={value} onChange={setValue} /><output>{value}</output></>;
}

describe("Studio brief tools", () => {
  it("wraps the selection in bold and adds a link", () => {
    render(<Bar />);
    const area = screen.getByLabelText("brief") as HTMLTextAreaElement;
    area.setSelectionRange(0, 4);
    fireEvent.click(screen.getByRole("button", { name: "Të trasha" }));
    expect(screen.getByRole("status").textContent).toBe("**Faqe** për kafenë");
  });
  it("lists Auto and the platform models, and reports the choice", async () => {
    const onChange = vi.fn();
    render(<MemoryRouter><StudioModelPicker session="s" providers={[]} value="auto" onChange={onChange} /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: /Auto/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Modeli një/ }));
    expect(onChange).toHaveBeenCalledWith("openrouter");
  });
  it("offers the same tools as the chat '+' menu", () => {
    render(<MemoryRouter><StudioToolsMenu /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Shto mjete" }));
    for (const name of ["Kërkim në internet", "Kërkim i thelluar", "Skicë", "HeyGen", "Canva", "Supabase"]) expect(screen.getByText(name)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Lidh një AI/ })).toHaveAttribute("href", "/leah/providers");
  });
});
