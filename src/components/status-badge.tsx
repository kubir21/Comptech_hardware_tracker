import { JOB_STATUS_LABEL } from "@/lib/format";

const STYLE = {
  assigned: "bg-amber-100 text-amber-900",
  arrived: "bg-blue-100 text-blue-900",
  completed: "bg-emerald-100 text-emerald-900",
} as const;

export function StatusBadge({ status }: { status: keyof typeof STYLE }) {
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STYLE[status]}`}>
      {JOB_STATUS_LABEL[status]}
    </span>
  );
}
