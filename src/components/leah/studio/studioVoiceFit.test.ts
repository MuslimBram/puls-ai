import { describe, expect, it } from "vitest";
import { fitScenesToSeconds, type Scene } from "./videoStudio";

const scene = (id: string, duration: number): Scene => ({ id, duration, start: 0, caption: "" });
const total = (scenes: Scene[]) => scenes.reduce((sum, s) => sum + s.duration, 0);

describe("fitting scenes to a voice", () => {
  it("makes the scenes last exactly as long as the voice, at least one second each", () => {
    const fitted = fitScenesToSeconds([scene("a", 5), scene("b", 5), scene("c", 5)], 20.4);
    expect(total(fitted)).toBe(20);
    expect(fitted.every((s) => s.duration >= 1)).toBe(true);
  });
  it("shortens without dropping below one second per scene and never passes five minutes", () => {
    expect(total(fitScenesToSeconds([scene("a", 10), scene("b", 10)], 3))).toBe(3);
    expect(total(fitScenesToSeconds([scene("a", 10), scene("b", 10)], 1))).toBe(2);
    expect(total(fitScenesToSeconds([scene("a", 10)], 900))).toBe(300);
  });
});
