import { describe, expect, it } from "vitest";
import { commentModeOf, withCommentMode } from "@/lib/commentReplyMode";

describe("comment reply mode", () => {
  it("is off unless a known mode is stored", () => {
    expect(commentModeOf(null)).toBe("off");
    expect(commentModeOf({})).toBe("off");
    expect(commentModeOf({ comment_replies: "everything" })).toBe("off");
    expect(commentModeOf([])).toBe("off");
  });
  it("reads public, dm and both", () => {
    expect(commentModeOf({ comment_replies: "public" })).toBe("public");
    expect(commentModeOf({ comment_replies: "dm" })).toBe("dm");
    expect(commentModeOf({ comment_replies: "both" })).toBe("both");
  });
  it("keeps the other agent switches when saving", () => {
    expect(withCommentMode({ support: true }, "both")).toEqual({ support: true, comment_replies: "both" });
    expect(withCommentMode(null, "dm")).toEqual({ comment_replies: "dm" });
    expect(withCommentMode([1], "off")).toEqual({ comment_replies: "off" });
  });
});
