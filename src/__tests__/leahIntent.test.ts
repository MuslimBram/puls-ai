import { describe, expect, it } from "vitest";
import { detectMediaIntent } from "@/lib/leahIntent";

describe("detectMediaIntent", () => {
  it("sends plain requests for a video or an image to the generator", () => {
    expect(detectMediaIntent("Krijo një video për Pulse AI")).toBe("video");
    expect(detectMediaIntent("Po, krijoje audion me zë mashkulli. Dhe bashkangjitja videos në sekonda")).toBe("video");
    expect(detectMediaIntent("Make a video about our new menu")).toBe("video");
    expect(detectMediaIntent("Bëj një imazh të një byrek")).toBe("image");
    expect(detectMediaIntent("Generate a picture of a bakery")).toBe("image");
  });
  it("leaves questions and writing about videos to the chat", () => {
    expect(detectMediaIntent("Si krijohet një video më e mirë?")).toBeNull();
    expect(detectMediaIntent("How do I create a video?")).toBeNull();
    expect(detectMediaIntent("Shkruaj 3 ide të shkurtra për video")).toBeNull();
    expect(detectMediaIntent("Krijo një skenar për video")).toBeNull();
    expect(detectMediaIntent("Create a plan for video content")).toBeNull();
    expect(detectMediaIntent("Përshëndetje")).toBeNull();
  });
});
