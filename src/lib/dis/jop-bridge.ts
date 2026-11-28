export type JopStationSummary = {
  sessionId: string;
  stationId: string;
  name: string;
  trackCount: number;
  tracks: { pieceId: string; type: string; label?: string; hasPlatform: boolean }[];
};
