import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { WhatsappHealthBanner } from "@/components/whatsapp-health";
import { requireUser } from "@/lib/auth/session";
import { formatIst } from "@/lib/format";
import { KIND_LABEL, NOTICES, canResend, listProblemMessages } from "@/lib/outbox-admin";
import { dismissAction, resendAction } from "./actions";

export const metadata = { title: "WhatsApp messages" };

const STATUS_HELP = {
  failed: "Not sent. WhatsApp refused it or it ran out of retries.",
  uncertain: "May have been sent. The connection dropped before WhatsApp confirmed it.",
} as const;

export default async function MessagesPage({ searchParams }: PageProps<"/admin/messages">) {
  const user = await requireUser("admin");
  const { notice } = await searchParams;
  const rows = await listProblemMessages();
  const noticeText = typeof notice === "string" && Object.hasOwn(NOTICES, notice) ? NOTICES[notice as keyof typeof NOTICES] : null;

  return (
    <AppShell user={user}>
      <Link href="/admin" className="text-sm text-brand underline">
        Back to jobs
      </Link>
      <h1 className="text-xl font-semibold">WhatsApp messages needing a decision</h1>
      {noticeText && (
        <p role="status" className="glass p-3 text-sm">
          {noticeText}
        </p>
      )}
      <WhatsappHealthBanner showLink={false} />

      {rows.length === 0 ? (
        <p className="glass p-4 text-sm text-muted">Nothing to review. Every message went out.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((m) => {
            const status = m.status as keyof typeof STATUS_HELP;
            return (
              <li key={m.id} className="glass flex flex-col gap-2 p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{KIND_LABEL[m.kind] ?? m.kind}</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      status === "failed" ? "bg-red-100 text-red-900" : "bg-amber-100 text-amber-900"
                    }`}
                  >
                    {status === "failed" ? "Not sent" : "Unconfirmed"}
                  </span>
                </div>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                  <dt className="text-muted">To</dt>
                  <dd>{m.toPhone}</dd>
                  {m.jobCode && (
                    <>
                      <dt className="text-muted">Job</dt>
                      <dd>
                        <Link href={`/admin/jobs/${m.jobId}`} className="text-brand underline">
                          {m.jobCode}
                        </Link>
                      </dd>
                    </>
                  )}
                  <dt className="text-muted">Queued</dt>
                  <dd>{formatIst(m.createdAt)}</dd>
                  <dt className="text-muted">Reason</dt>
                  <dd className="break-words">{m.lastError ?? STATUS_HELP[status]}</dd>
                </dl>
                <p className="text-muted">{STATUS_HELP[status]}</p>
                <div className="flex flex-wrap gap-2">
                  {canResend(m.kind) ? (
                    <form action={resendAction}>
                      <input type="hidden" name="id" value={m.id} />
                      <button className="btn btn-primary min-h-10 px-3 py-1 text-sm">
                        {status === "uncertain" ? "Send again (may duplicate)" : "Send again"}
                      </button>
                    </form>
                  ) : (
                    <p className="text-muted">Codes are never resent. The engineer can send a new code or use a signature.</p>
                  )}
                  <form action={dismissAction}>
                    <input type="hidden" name="id" value={m.id} />
                    <button className="btn btn-ghost min-h-10 px-3 py-1 text-sm">Dismiss</button>
                  </form>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </AppShell>
  );
}
