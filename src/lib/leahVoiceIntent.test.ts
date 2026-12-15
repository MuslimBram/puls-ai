import { describe, expect, it } from "vitest";
import { detectMediaIntent, detectVoice, spokenText } from "./leahIntent";

describe("LEAH voice requests in chat", () => {
  it("sends a voice to the generator only when there are words to speak", () => {
    expect(detectMediaIntent("krijo audion me zë mashkulli: Mirë se vini në picërinë tonë")).toBe("voice");
    expect(spokenText("krijo audion me zë mashkulli: Mirë se vini në picërinë tonë")).toBe("Mirë se vini në picërinë tonë");
    expect(detectMediaIntent("krijo audio me zë femre «Mirëmëngjes!»")).toBe("voice");
    expect(detectMediaIntent("Po, krijoje audion me ze Mashkulli. Dhe bashkangjitja Videos ne sekonda te pershtatshme!")).toBeNull();
  });
  it("picks the male or female voice from the words", () => {
    expect(detectVoice("me zë mashkulli")).toBe("male");
    expect(detectVoice("zë femre")).toBe("female");
    expect(detectVoice("lexoje këtë")).toBeUndefined();
  });
  it("keeps video and image requests as before", () => {
    expect(detectMediaIntent("krijo një video për kafenë")).toBe("video");
    expect(detectMediaIntent("krijo një video me zë")).toBe("video");
    expect(detectMediaIntent("bëj një foto të pizzës")).toBe("image");
    expect(detectMediaIntent("si të krijoj një video?")).toBeNull();
  });
});
