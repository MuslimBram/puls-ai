import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BUSINESS_AI_TONE_OPTIONS, BusinessProfileAiOrbitSelectors } from "./BusinessProfileAiOrbitSelectors";

describe("BusinessProfileAiOrbitSelectors", () => {
  it("keeps the existing tone option values", () => {
    expect(BUSINESS_AI_TONE_OPTIONS.map((option) => option.value)).toEqual([
      "professional",
      "friendly",
      "casual",
      "formal",
      "persuasive",
    ]);
  });

  it("shows no language picker", () => {
    render(<BusinessProfileAiOrbitSelectors tone="professional" onToneChange={vi.fn()} />);
    expect(screen.queryByText("AI Language")).toBeNull();
  });

  it("only changes the tone after explicit user selection", () => {
    const onToneChange = vi.fn();
    render(<BusinessProfileAiOrbitSelectors tone="professional" onToneChange={onToneChange} />);
    expect(onToneChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("option", { name: "Friendly" }));
    expect(onToneChange).toHaveBeenCalledWith("friendly");
  });
});
