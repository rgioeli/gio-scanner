import type { BounceDirection, BounceQuality, BounceQualityFactor, BounceHtfContext, MaBounceZone } from "./types";
import type { MaValues } from "@/lib/strategies/ma/types";

export function scoreBounceQuality(input: {
  direction: BounceDirection;
  htf: BounceHtfContext;
  zone: MaBounceZone;
  values: MaValues;
  setupType: "BOUNCE" | "RECLAIM" | "REJECTION";
  rejectionOk: boolean;
  fresh: boolean;
  extended: boolean;
  slopesRising: boolean;
}): { quality: BounceQuality; factors: BounceQualityFactor[] } {
  const factors: BounceQualityFactor[] = [
    { label: `${input.zone.label}`, met: true },
    { label: input.setupType === "RECLAIM" ? "Closed reclaim" : "Closed rejection", met: input.rejectionOk },
    { label: "5m aligned", met: input.htf.legs.find((l) => l.timeframe === "5m")?.direction === (input.direction === "long" ? "bullish" : "bearish") },
    { label: "15m aligned", met: input.htf.legs.find((l) => l.timeframe === "15m")?.direction === (input.direction === "long" ? "bullish" : "bearish") },
    { label: "HTF aligned pair", met: input.htf.aligned },
    { label: "Not counter-trend", met: !input.htf.counterTrend },
    { label: "Zone confluence", met: input.zone.members.length >= 2 || input.zone.members.includes(200) },
    {
      label: input.direction === "long" ? "Above MA200" : "Below MA200",
      met:
        input.values.ma200 != null &&
        (input.direction === "long"
          ? (input.values.ma21 ?? 0) > input.values.ma200
          : (input.values.ma21 ?? 0) < input.values.ma200),
    },
    { label: "MA slopes supportive", met: input.slopesRising },
    { label: "Fresh trigger", met: input.fresh },
    { label: "Not extended", met: !input.extended },
  ];

  const met = factors.filter((f) => f.met).length;
  let quality: BounceQuality = "WEAK";
  if (met >= 9 && input.htf.aligned && !input.htf.counterTrend) quality = "STRONG";
  else if (met >= 7 && !input.htf.counterTrend) quality = "GOOD";
  else if (met >= 5) quality = "MARGINAL";
  return { quality, factors };
}
