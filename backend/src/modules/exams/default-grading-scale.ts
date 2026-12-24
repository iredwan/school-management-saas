import type { Prisma } from "../../generated/prisma/client.js";

/**
 * Default grading scale (P11-01, resolving the P3-07 deferral).
 *
 * Every school gets this Bangladeshi GPA-5 scale at sign-up and via the
 * P11-01 backfill migration; `school_settings.default_grading_scale_id`
 * points at it. Shared by AuthService.register and the dev seed, so both
 * create the exact same bands (the DB exclusion constraint rejects overlaps).
 */
export const DEFAULT_GRADING_SCALE_NAME = "Default Grading Scale";

export interface DefaultGradingBand {
  readonly minPercent: string;
  readonly maxPercent: string;
  readonly gradeLabel: string;
  readonly gradePoint: string;
  readonly isPass: boolean;
}

export const DEFAULT_GRADING_BANDS: readonly DefaultGradingBand[] = [
  {
    minPercent: "80",
    maxPercent: "100",
    gradeLabel: "A+",
    gradePoint: "5.00",
    isPass: true,
  },
  {
    minPercent: "70",
    maxPercent: "79.99",
    gradeLabel: "A",
    gradePoint: "4.00",
    isPass: true,
  },
  {
    minPercent: "60",
    maxPercent: "69.99",
    gradeLabel: "A-",
    gradePoint: "3.50",
    isPass: true,
  },
  {
    minPercent: "50",
    maxPercent: "59.99",
    gradeLabel: "B",
    gradePoint: "3.00",
    isPass: true,
  },
  {
    minPercent: "40",
    maxPercent: "49.99",
    gradeLabel: "C",
    gradePoint: "2.00",
    isPass: true,
  },
  {
    minPercent: "33",
    maxPercent: "39.99",
    gradeLabel: "D",
    gradePoint: "1.00",
    isPass: true,
  },
  {
    minPercent: "0",
    maxPercent: "32.99",
    gradeLabel: "F",
    gradePoint: "0.00",
    isPass: false,
  },
];

/**
 * Creates the default scale + bands for one school inside the caller's
 * tenant transaction and returns the new scale id. The caller wires it into
 * `school_settings.default_grading_scale_id`.
 */
export async function createDefaultGradingScale(
  tx: Prisma.TransactionClient,
  schoolId: string,
): Promise<string> {
  const scale = await tx.gradingScale.create({
    data: {
      schoolId,
      name: DEFAULT_GRADING_SCALE_NAME,
      isDefault: true,
    },
    select: { id: true },
  });
  await tx.gradingScaleBand.createMany({
    data: DEFAULT_GRADING_BANDS.map((band) => ({
      schoolId,
      scaleId: scale.id,
      minPercent: band.minPercent,
      maxPercent: band.maxPercent,
      gradeLabel: band.gradeLabel,
      gradePoint: band.gradePoint,
      isPass: band.isPass,
    })),
  });
  return scale.id;
}
