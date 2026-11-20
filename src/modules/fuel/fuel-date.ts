const BUSINESS_TIMEZONE_OFFSET = "+05:30";
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Fuel dates are selected as Indian business-calendar days. Build the query
 * boundaries with an explicit offset so production server timezone cannot
 * change which records belong to the selected day.
 */
const parseBusinessDayStart = (value: string): Date | undefined => {
  if (!DATE_ONLY_PATTERN.test(value)) return undefined;

  const date = new Date(`${value}T00:00:00.000${BUSINESS_TIMEZONE_OFFSET}`);
  return Number.isNaN(date.getTime()) ? undefined : date;
};

export const buildFuelDateFilter = (startDate?: string, endDate?: string) => {
  const filter: { $gte?: Date; $lt?: Date } = {};

  if (startDate) {
    const start = parseBusinessDayStart(startDate);
    if (start) filter.$gte = start;
  }

  if (endDate) {
    const end = parseBusinessDayStart(endDate);
    if (end) {
      const nextDay = new Date(end);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      filter.$lt = nextDay;
    }
  }

  return Object.keys(filter).length > 0 ? filter : undefined;
};
