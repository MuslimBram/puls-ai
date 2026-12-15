import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { LeahWorkPanel } from "./LeahWorkPanel";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { storage: { from: () => ({ createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://files.test/${path}` } }) }) } },
}));
vi.mock("./studio/studioProjects", () => ({ listStudioProjects: async () => [] }));

const panel = (onNote: (text: string) => void) => (
  <MemoryRouter>
    <LeahWorkPanel results={[{ id: "v1", path: "a/v.mp4", kind: "video", label: "Video 1" }]} onNote={onNote} latestText={null} attachmentNames={[]} onAttach={() => {}} workspaceId="w" />
  </MemoryRouter>
);

describe("LEAH work panel", () => {
  it("shows a finished video beside the chat and sends a note with the second it refers to", async () => {
    const onNote = vi.fn();
    const { container } = render(panel(onNote));
    await waitFor(() => expect(container.querySelector("video")).not.toBeNull());
    const video = container.querySelector("video")!;
    expect(video.getAttribute("src")).toBe("https://files.test/a/v.mp4");
    Object.defineProperty(video, "currentTime", { value: 12.4, configurable: true });
    fireEvent.pause(video);
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "Titrat të jenë më të mëdha" } });
    fireEvent.click(screen.getByRole("button", { name: /Add note|Shto shënimin/ }));
    expect(onNote).toHaveBeenCalledWith("[Video 1 · 0:12] Titrat të jenë më të mëdha");
  });
});
