import type {
  MaCrossEvent,
  MaLongTermAlignment,
  MaPricePosition,
  MaShortTermStack,
  MaStrategyState,
  MaValues,
} from "./types";

const SHORT_CROSS_IDS = new Set(["21/50", "21/100", "50/100"]);

export function perfectBullishStack(values: MaValues): boolean {
  const { ma21, ma50, ma100, ma200 } = values;
  if (ma21 == null || ma50 == null || ma100 == null || ma200 == null) return false;
  return ma21 > ma50 && ma50 > ma100 && ma100 > ma200;
}

export function perfectBearishStack(values: MaValues): boolean {
  const { ma21, ma50, ma100, ma200 } = values;
  if (ma21 == null || ma50 == null || ma100 == null || ma200 == null) return false;
  return ma21 < ma50 && ma50 < ma100 && ma100 < ma200;
}

export function longTermAlignment(values: MaValues): MaLongTermAlignment {
  const { ma21, ma50, ma100, ma200 } = values;
  if (ma21 == null || ma50 == null || ma100 == null || ma200 == null) return "MIXED";
  const above = ma21 > ma200 && ma50 > ma200 && ma100 > ma200;
  const below = ma21 < ma200 && ma50 < ma200 && ma100 < ma200;
  if (above) return "BULLISH_200";
  if (below) return "BEARISH_200";
  return "MIXED";
}

export function shortTermStack(values: MaValues): MaShortTermStack {
  const { ma21, ma50, ma100 } = values;
  if (ma21 == null || ma50 == null || ma100 == null) return "MIXED";
  if (ma21 > ma50 && ma50 > ma100) return "BULLISH";
  if (ma21 < ma50 && ma50 < ma100) return "BEARISH";
  return "MIXED";
}

export function pricePosition(price: number | null, values: MaValues): MaPricePosition {
  const cmp = (ma: number | null) => (price == null || ma == null ? null : price > ma);
  return {
    above21: cmp(values.ma21),
    above50: cmp(values.ma50),
    above100: cmp(values.ma100),
    above200: cmp(values.ma200),
  };
}

export function alignmentCount200(values: MaValues, side: "bullish" | "bearish"): number {
  const { ma21, ma50, ma100, ma200 } = values;
  if (ma21 == null || ma50 == null || ma100 == null || ma200 == null) return 0;
  const pts = [ma21, ma50, ma100];
  if (side === "bullish") return pts.filter((v) => v > ma200).length;
  return pts.filter((v) => v < ma200).length;
}

function shortDeteriorating(values: MaValues): boolean {
  const { ma21, ma50, ma100 } = values;
  if (ma21 == null || ma50 == null || ma100 == null) return false;
  return ma21 < ma50 || ma21 < ma100 || ma50 < ma100;
}

function shortImproving(values: MaValues): boolean {
  const { ma21, ma50, ma100 } = values;
  if (ma21 == null || ma50 == null || ma100 == null) return false;
  return ma21 > ma50 || ma21 > ma100 || ma50 > ma100;
}

function recentShortCrosses(events: MaCrossEvent[], direction: "BULLISH" | "BEARISH"): MaCrossEvent[] {
  return events.filter(
    (e) =>
      e.status === "CONFIRMED" &&
      e.direction === direction &&
      SHORT_CROSS_IDS.has(e.id) &&
      (e.recency === "JUST_CROSSED" || e.recency === "RECENT"),
  );
}

function priceSupportsBearishShift(pos: MaPricePosition): boolean {
  const belowShort = [pos.above21, pos.above50, pos.above100].filter((v) => v === false).length;
  return belowShort >= 2;
}

function priceSupportsBullishShift(pos: MaPricePosition): boolean {
  const aboveShort = [pos.above21, pos.above50, pos.above100].filter((v) => v === true).length;
  return aboveShort >= 2;
}

/**
 * Single global MA classifier for every symbol and timeframe.
 * Do not re-interpret this in UI components.
 */
export function classifyMaStrategy(input: {
  ready: boolean;
  values: MaValues;
  price: number | null;
  crossEvents: MaCrossEvent[];
}): {
  overallState: MaStrategyState;
  longTermAlignment: MaLongTermAlignment;
  shortTermStack: MaShortTermStack;
  pricePosition: MaPricePosition;
  perfectBullishStack: boolean;
  perfectBearishStack: boolean;
  alignmentCount: number;
} {
  const pos = pricePosition(input.price, input.values);
  if (!input.ready) {
    return {
      overallState: "INSUFFICIENT_DATA",
      longTermAlignment: "MIXED",
      shortTermStack: "MIXED",
      pricePosition: pos,
      perfectBullishStack: false,
      perfectBearishStack: false,
      alignmentCount: 0,
    };
  }

  const longTerm = longTermAlignment(input.values);
  const short = shortTermStack(input.values);
  const perfectBull = perfectBullishStack(input.values);
  const perfectBear = perfectBearishStack(input.values);
  const alignBull = alignmentCount200(input.values, "bullish");
  const alignBear = alignmentCount200(input.values, "bearish");
  const recentBear = recentShortCrosses(input.crossEvents, "BEARISH");
  const recentBull = recentShortCrosses(input.crossEvents, "BULLISH");

  if (perfectBull) {
    return {
      overallState: "PERFECT_BULLISH_STACK",
      longTermAlignment: longTerm,
      shortTermStack: short,
      pricePosition: pos,
      perfectBullishStack: true,
      perfectBearishStack: false,
      alignmentCount: alignBull,
    };
  }
  if (perfectBear) {
    return {
      overallState: "PERFECT_BEARISH_STACK",
      longTermAlignment: longTerm,
      shortTermStack: short,
      pricePosition: pos,
      perfectBullishStack: false,
      perfectBearishStack: true,
      alignmentCount: alignBear,
    };
  }

  // Bullish 200 + short-term deterioration => BEARISH_SHIFT (never "Full Bullish")
  if (longTerm === "BULLISH_200" && shortDeteriorating(input.values)) {
    if (recentBear.length > 0 || short === "BEARISH" || priceSupportsBearishShift(pos)) {
      return {
        overallState: "BEARISH_SHIFT",
        longTermAlignment: longTerm,
        shortTermStack: short,
        pricePosition: pos,
        perfectBullishStack: false,
        perfectBearishStack: false,
        alignmentCount: alignBull,
      };
    }
  }

  // Bearish 200 + short-term improvement => recovery / shift
  if (longTerm === "BEARISH_200" && shortImproving(input.values)) {
    if (short === "BULLISH" && recentBull.length > 0) {
      return {
        overallState: "BULLISH_RECOVERY",
        longTermAlignment: longTerm,
        shortTermStack: short,
        pricePosition: pos,
        perfectBullishStack: false,
        perfectBearishStack: false,
        alignmentCount: alignBear,
      };
    }
    if (recentBull.length > 0 || short === "BULLISH" || priceSupportsBullishShift(pos)) {
      return {
        overallState: "BULLISH_SHIFT",
        longTermAlignment: longTerm,
        shortTermStack: short,
        pricePosition: pos,
        perfectBullishStack: false,
        perfectBearishStack: false,
        alignmentCount: alignBear,
      };
    }
  }

  // Mixed 200: transitions only with recent confirming crosses
  if (longTerm === "MIXED") {
    if (short === "BEARISH" && recentBear.length > 0) {
      return {
        overallState: "BEARISH_RECOVERY",
        longTermAlignment: longTerm,
        shortTermStack: short,
        pricePosition: pos,
        perfectBullishStack: false,
        perfectBearishStack: false,
        alignmentCount: Math.max(alignBull, alignBear),
      };
    }
    if (shortDeteriorating(input.values) && recentBear.length > 0) {
      return {
        overallState: "BEARISH_SHIFT",
        longTermAlignment: longTerm,
        shortTermStack: short,
        pricePosition: pos,
        perfectBullishStack: false,
        perfectBearishStack: false,
        alignmentCount: Math.max(alignBull, alignBear),
      };
    }
    if (short === "BULLISH" && recentBull.length > 0) {
      return {
        overallState: "BULLISH_RECOVERY",
        longTermAlignment: longTerm,
        shortTermStack: short,
        pricePosition: pos,
        perfectBullishStack: false,
        perfectBearishStack: false,
        alignmentCount: Math.max(alignBull, alignBear),
      };
    }
    if (shortImproving(input.values) && recentBull.length > 0) {
      return {
        overallState: "BULLISH_SHIFT",
        longTermAlignment: longTerm,
        shortTermStack: short,
        pricePosition: pos,
        perfectBullishStack: false,
        perfectBearishStack: false,
        alignmentCount: Math.max(alignBull, alignBear),
      };
    }
  }

  if (longTerm === "BULLISH_200") {
    return {
      overallState: "BULLISH_200_ALIGNMENT",
      longTermAlignment: longTerm,
      shortTermStack: short,
      pricePosition: pos,
      perfectBullishStack: false,
      perfectBearishStack: false,
      alignmentCount: alignBull,
    };
  }
  if (longTerm === "BEARISH_200") {
    return {
      overallState: "BEARISH_200_ALIGNMENT",
      longTermAlignment: longTerm,
      shortTermStack: short,
      pricePosition: pos,
      perfectBullishStack: false,
      perfectBearishStack: false,
      alignmentCount: alignBear,
    };
  }

  return {
    overallState: "MIXED",
    longTermAlignment: longTerm,
    shortTermStack: short,
    pricePosition: pos,
    perfectBullishStack: false,
    perfectBearishStack: false,
    alignmentCount: Math.max(alignBull, alignBear),
  };
}

export function deriveStrategyState(input: {
  values: MaValues;
  price: number | null;
  crossEvents: MaCrossEvent[];
  ready: boolean;
}): MaStrategyState {
  return classifyMaStrategy(input).overallState;
}

export function stateLabel(state: MaStrategyState): string {
  switch (state) {
    case "PERFECT_BULLISH_STACK":
      return "Perfect Bullish Stack";
    case "PERFECT_BEARISH_STACK":
      return "Perfect Bearish Stack";
    case "BEARISH_SHIFT":
      return "Bearish Shift";
    case "BULLISH_SHIFT":
      return "Bullish Shift";
    case "BULLISH_RECOVERY":
      return "Bullish Recovery";
    case "BEARISH_RECOVERY":
      return "Bearish Recovery";
    case "BULLISH_200_ALIGNMENT":
      return "Bullish 200 Alignment";
    case "BEARISH_200_ALIGNMENT":
      return "Bearish 200 Alignment";
    case "MIXED":
      return "Mixed";
    case "INSUFFICIENT_DATA":
      return "Collecting";
    default:
      return "Neutral";
  }
}

export function longTermLabel(alignment: MaLongTermAlignment): string {
  switch (alignment) {
    case "BULLISH_200":
      return "Bullish 200 Alignment";
    case "BEARISH_200":
      return "Bearish 200 Alignment";
    default:
      return "Mixed 200 Alignment";
  }
}

export function shortTermLabel(stack: MaShortTermStack): string {
  switch (stack) {
    case "BULLISH":
      return "Bullish";
    case "BEARISH":
      return "Bearish";
    default:
      return "Mixed";
  }
}

export function stateDirection(state: MaStrategyState): "bullish" | "bearish" | "neutral" {
  switch (state) {
    case "PERFECT_BULLISH_STACK":
    case "BULLISH_SHIFT":
    case "BULLISH_RECOVERY":
    case "BULLISH_200_ALIGNMENT":
      return "bullish";
    case "PERFECT_BEARISH_STACK":
    case "BEARISH_SHIFT":
    case "BEARISH_RECOVERY":
    case "BEARISH_200_ALIGNMENT":
      return "bearish";
    default:
      return "neutral";
  }
}

export function stateTone(
  state: MaStrategyState,
): "perfect-bull" | "align-bull" | "shift-bull" | "perfect-bear" | "align-bear" | "shift-bear" | "mixed" | "neutral" {
  switch (state) {
    case "PERFECT_BULLISH_STACK":
      return "perfect-bull";
    case "BULLISH_200_ALIGNMENT":
      return "align-bull";
    case "BULLISH_SHIFT":
    case "BULLISH_RECOVERY":
      return "shift-bull";
    case "PERFECT_BEARISH_STACK":
      return "perfect-bear";
    case "BEARISH_200_ALIGNMENT":
      return "align-bear";
    case "BEARISH_SHIFT":
    case "BEARISH_RECOVERY":
      return "shift-bear";
    case "MIXED":
      return "mixed";
    default:
      return "neutral";
  }
}
