import Image from "next/image";
import Link from "next/link";
import { logoutAction } from "@/app/login/actions";
import type { SessionUser } from "@/lib/auth/session";

export function AppShell({
  user,
  children,
}: {
  user: SessionUser;
  children: React.ReactNode;
}) {
  const home = user.role === "admin" ? "/admin" : "/engineer";
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col px-4 pb-10">
      <header className="flex items-center justify-between gap-3 py-4">
        <Link href={home} className="flex items-center gap-3">
          <Image src="/images/logo.webp" alt="Comptech" width={56} height={35} priority />
          <span className="font-semibold text-brand">Field Tracker</span>
        </Link>
        <form action={logoutAction} className="flex items-center gap-3 text-sm">
          <span className="hidden text-muted sm:inline">{user.name}</span>
          <button className="btn btn-ghost min-h-10 px-3 py-1 text-sm">Sign out</button>
        </form>
      </header>
      <main className="flex flex-1 flex-col gap-4">{children}</main>
    </div>
  );
}
