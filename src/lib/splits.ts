import type { SplitMethod, TransactionSection } from "./types.ts";

export interface SplitParticipantInput {
  name: string;
  phone: string;
  /** Major units (e.g. rupees) when splitMethod === 'custom_amount' */
  customAmount?: number;
  /** Percentage 0-100 when splitMethod === 'percentage' */
  percentage?: number;
}

export interface ComputedParticipantShare {
  name: string;
  phone: string;
  shareAmountPaise: number;
  sharePercentBps: number | null;
}

export interface ComputedSplitResult {
  totalAmountPaise: number;
  includePayer: boolean;
  payerSharePaise: number;
  shares: ComputedParticipantShare[];
}

/**
 * Computes exact integer minor-unit shares across Standard Split and Paid on Behalf sections.
 * Guarantees that payerSharePaise + sum(shares) === totalAmountPaise with zero rounding loss.
 */
export function computeTransactionShares(params: {
  totalAmountPaise: number;
  section: TransactionSection;
  splitMethod: SplitMethod;
  includePayer: boolean;
  participants: SplitParticipantInput[];
}): ComputedSplitResult {
  const { totalAmountPaise, section, participants } = params;

  if (!Number.isInteger(totalAmountPaise) || totalAmountPaise <= 0) {
    throw new Error("Total amount must be a positive integer in minor units.");
  }

  if (participants.length === 0) {
    throw new Error("Add at least one participant.");
  }

  // Paid on Behalf (IOU): payer owes 0%, participants cover 100%.
  if (section === "paid_on_behalf") {
    const effectiveMethod: SplitMethod =
      params.splitMethod === "custom_amount" || params.splitMethod === "percentage"
        ? params.splitMethod
        : "equal";

    if (effectiveMethod === "equal") {
      const shares = distributeEqual(totalAmountPaise, participants, false);
      return {
        totalAmountPaise,
        includePayer: false,
        payerSharePaise: 0,
        shares: shares.participantShares,
      };
    }

    if (effectiveMethod === "custom_amount") {
      const shares = computeCustomAmounts(totalAmountPaise, participants, false);
      return {
        totalAmountPaise,
        includePayer: false,
        payerSharePaise: 0,
        shares: shares.participantShares,
      };
    }

    const shares = computePercentageSplits(totalAmountPaise, participants, false);
    return {
      totalAmountPaise,
      includePayer: false,
      payerSharePaise: 0,
      shares: shares.participantShares,
    };
  }

  // Standard Split
  if (params.splitMethod === "equal" || params.splitMethod === "full_iou") {
    const result = distributeEqual(
      totalAmountPaise,
      participants,
      params.includePayer,
    );
    return {
      totalAmountPaise,
      includePayer: params.includePayer,
      payerSharePaise: result.payerSharePaise,
      shares: result.participantShares,
    };
  }

  if (params.splitMethod === "custom_amount") {
    const result = computeCustomAmounts(
      totalAmountPaise,
      participants,
      params.includePayer,
    );
    return {
      totalAmountPaise,
      includePayer: params.includePayer,
      payerSharePaise: result.payerSharePaise,
      shares: result.participantShares,
    };
  }

  const result = computePercentageSplits(
    totalAmountPaise,
    participants,
    params.includePayer,
  );
  return {
    totalAmountPaise,
    includePayer: params.includePayer,
    payerSharePaise: result.payerSharePaise,
    shares: result.participantShares,
  };
}

function distributeEqual(
  totalAmountPaise: number,
  participants: SplitParticipantInput[],
  includePayer: boolean,
): { payerSharePaise: number; participantShares: ComputedParticipantShare[] } {
  const divisor = participants.length + (includePayer ? 1 : 0);
  const base = Math.floor(totalAmountPaise / divisor);
  let remainder = totalAmountPaise % divisor;

  if (base <= 0) {
    throw new Error(
      "Total amount is too small to split across the selected participants.",
    );
  }

  let payerSharePaise = 0;
  if (includePayer) {
    payerSharePaise = base;
    if (remainder > 0) {
      payerSharePaise += 1;
      remainder -= 1;
    }
  }

  const participantShares: ComputedParticipantShare[] = participants.map(
    (participant) => {
      let amount = base;
      if (remainder > 0) {
        amount += 1;
        remainder -= 1;
      }
      return {
        name: participant.name.trim(),
        phone: participant.phone.trim(),
        shareAmountPaise: amount,
        sharePercentBps: Math.round((amount / totalAmountPaise) * 10000),
      };
    },
  );

  return { payerSharePaise, participantShares };
}

function computeCustomAmounts(
  totalAmountPaise: number,
  participants: SplitParticipantInput[],
  includePayer: boolean,
): { payerSharePaise: number; participantShares: ComputedParticipantShare[] } {
  let participantTotalPaise = 0;
  const participantShares: ComputedParticipantShare[] = participants.map(
    (participant) => {
      const raw = participant.customAmount;
      if (raw === undefined || !Number.isFinite(raw) || raw <= 0) {
        throw new Error(
          `Enter a positive custom amount for ${participant.name || "each participant"}.`,
        );
      }
      const sharePaise = Math.round(raw * 100);
      if (sharePaise <= 0) {
        throw new Error(
          `Custom amount for ${participant.name || "participant"} must be at least 0.01.`,
        );
      }
      participantTotalPaise += sharePaise;
      return {
        name: participant.name.trim(),
        phone: participant.phone.trim(),
        shareAmountPaise: sharePaise,
        sharePercentBps: Math.round((sharePaise / totalAmountPaise) * 10000),
      };
    },
  );

  if (includePayer) {
    if (participantTotalPaise > totalAmountPaise) {
      throw new Error(
        "Participant amounts exceed the total bill amount.",
      );
    }
    return {
      payerSharePaise: totalAmountPaise - participantTotalPaise,
      participantShares,
    };
  }

  if (participantTotalPaise !== totalAmountPaise) {
    throw new Error(
      `Custom amounts must add up to the full total (${(totalAmountPaise / 100).toFixed(2)}).`,
    );
  }

  return { payerSharePaise: 0, participantShares };
}

function computePercentageSplits(
  totalAmountPaise: number,
  participants: SplitParticipantInput[],
  includePayer: boolean,
): { payerSharePaise: number; participantShares: ComputedParticipantShare[] } {
  let participantBpsSum = 0;
  const participantBpsList = participants.map((participant) => {
    const pct = participant.percentage;
    if (pct === undefined || !Number.isFinite(pct) || pct <= 0) {
      throw new Error(
        `Enter a positive percentage for ${participant.name || "each participant"}.`,
      );
    }
    const bps = Math.round(pct * 100);
    if (bps <= 0) {
      throw new Error(
        `Percentage for ${participant.name || "participant"} must be greater than 0%.`,
      );
    }
    participantBpsSum += bps;
    return bps;
  });

  if (includePayer) {
    if (participantBpsSum > 10000) {
      throw new Error("Participant percentages cannot exceed 100%.");
    }
  } else if (participantBpsSum !== 10000) {
    throw new Error("Participant percentages must add up to exactly 100%.");
  }

  const payerBps = includePayer ? 10000 - participantBpsSum : 0;

  // Hamilton / largest-remainder allocation in paise so total matches exactly.
  const entries = [
    ...(includePayer
      ? [{ index: -1, bps: payerBps }]
      : []),
    ...participantBpsList.map((bps, index) => ({ index, bps })),
  ];

  const exactList = entries.map((entry) => {
    const exact = (totalAmountPaise * entry.bps) / 10000;
    const floor = Math.floor(exact);
    return {
      ...entry,
      paise: floor,
      fraction: exact - floor,
    };
  });

  let allocated = exactList.reduce((acc, item) => acc + item.paise, 0);
  let remaining = totalAmountPaise - allocated;

  const byFraction = [...exactList].sort((a, b) => b.fraction - a.fraction);
  for (let i = 0; i < byFraction.length && remaining > 0; i++) {
    byFraction[i].paise += 1;
    remaining -= 1;
    allocated += 1;
  }

  const payerEntry = exactList.find((item) => item.index === -1);
  const payerSharePaise = payerEntry ? payerEntry.paise : 0;

  const participantShares: ComputedParticipantShare[] = participants.map(
    (participant, index) => {
      const found = exactList.find((item) => item.index === index)!;
      if (found.paise <= 0) {
        throw new Error(
          `Percentage share for ${participant.name} rounds to 0.00.`,
        );
      }
      return {
        name: participant.name.trim(),
        phone: participant.phone.trim(),
        shareAmountPaise: found.paise,
        sharePercentBps: found.bps,
      };
    },
  );

  return { payerSharePaise, participantShares };
}
