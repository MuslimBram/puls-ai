/** Funksione të pastra për KPI-të e panelit (pa varësi nga databaza, të testueshme). */

export type ChannelLite = {
  id: string;
  channel_name: string;
  channel_type: string;
  is_enabled: boolean;
  reconnect_required?: boolean | null;
  connection_status?: string | null;
  last_error?: string | null;
};

/** Ndryshimi në përqindje; null kur periudha e mëparshme është zero (nuk ka bazë krahasimi). */
export const percentChange = (current: number, previous: number): number | null =>
  previous > 0 ? Math.round(((current - previous) / previous) * 100) : null;

/** Kanalet që kërkojnë veprim: të lidhura por të prishura, ose me gabim të fundit. */
export const channelsNeedingAttention = (channels: ChannelLite[]) =>
  channels.filter(
    (c) =>
      c.is_enabled &&
      (c.reconnect_required || c.connection_status === "disconnected" || c.connection_status === "error" || !!c.last_error),
  );

