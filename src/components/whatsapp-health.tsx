import Link from "next/link";
import { formatIst } from "@/lib/format";
import { getWhatsappHealth } from "@/lib/outbox-admin";

/** Shown to admins only when something needs attention; silent when all is well. */
export async function WhatsappHealthBanner({ showLink = true }: { showLink?: boolean }) {
  const health = await getWhatsappHealth();
  const issues: string[] = [];
  if (health.workerStale) {
    issues.push(
      health.workerSeenAt
        ? `The message sender has not checked in since ${formatIst(health.workerSeenAt)}. Messages are not going out.`
        : "The message sender has never run. Messages are not going out.",
    );
  }
  if (!health.workerStale && health.whatsappLinked === false) {
    issues.push("WhatsApp is not linked on the server. Link the Comptech number again to resume sending.");
  }
  if (health.problemCount > 0) {
    issues.push(`${health.problemCount} WhatsApp message(s) failed or may not have been delivered.`);
  }
  if (!issues.length) return null;

  return (
    <section role="alert" className="glass flex flex-col gap-2 border border-red-300 p-4 text-sm">
      <h2 className="font-semibold text-red-800">WhatsApp needs attention</h2>
      <ul className="list-disc pl-5">
        {issues.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
      {showLink && health.problemCount > 0 && (
        <Link href="/admin/messages" className="text-brand underline">
          Review messages
        </Link>
      )}
    </section>
  );
}
