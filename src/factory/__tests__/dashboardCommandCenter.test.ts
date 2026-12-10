import { describe, expect, it } from "vitest";
import { channelsNeedingAttention, percentChange } from "@/lib/dashboardKpis";

describe("percentChange", () => {
  it("kthen null kur periudha e mëparshme është zero (pa bazë krahasimi)", () => {
    expect(percentChange(5, 0)).toBeNull();
    expect(percentChange(0, 0)).toBeNull();
  });
  it("llogarit rritjen dhe rënien në përqindje", () => {
    expect(percentChange(150, 100)).toBe(50);
    expect(percentChange(50, 100)).toBe(-50);
    expect(percentChange(100, 100)).toBe(0);
  });
});

describe("channelsNeedingAttention", () => {
  const base = { id: "1", channel_name: "WA", channel_type: "whatsapp", is_enabled: true };
  it("nuk numëron kanalet e çaktivizuara ose të shëndetshme", () => {
    expect(channelsNeedingAttention([{ ...base, is_enabled: false, connection_status: "error" }])).toHaveLength(0);
    expect(channelsNeedingAttention([{ ...base, connection_status: "connected" }])).toHaveLength(0);
  });
  it("numëron kanalet e prishura, që kërkojnë rilidhje ose kanë gabim", () => {
    expect(channelsNeedingAttention([{ ...base, connection_status: "error" }])).toHaveLength(1);
    expect(channelsNeedingAttention([{ ...base, reconnect_required: true }])).toHaveLength(1);
    expect(channelsNeedingAttention([{ ...base, last_error: "token skaduar" }])).toHaveLength(1);
  });
});
