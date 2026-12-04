import Image from "next/image";
import { redirect } from "next/navigation";
import { getSessionUser, homePathFor } from "@/lib/auth/session";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const user = await getSessionUser();
  if (user) redirect(homePathFor(user.role));
  const { next } = await searchParams;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-4">
      <div className="flex flex-col items-center gap-2">
        <Image src="/images/logo.webp" alt="Comptech" width={110} height={68} priority />
        <h1 className="text-xl font-semibold text-brand">Field Tracker</h1>
      </div>
      <div className="glass p-5">
        <LoginForm next={typeof next === "string" ? next : ""} />
      </div>
    </div>
  );
}
