const IST = "Asia/Kolkata";

export function formatIst(date: Date | string | null | undefined): string {
  if (!date) return "-";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(date));
}

export const JOB_TYPE_LABEL = { delivery: "Delivery", repair: "Repair" } as const;
export const JOB_STATUS_LABEL = {
  assigned: "Assigned",
  arrived: "Arrived",
  completed: "Completed",
} as const;
