import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-xl font-semibold text-brand">Page not found</h1>
      <p className="text-sm text-muted">This page does not exist, or it is not available to your account.</p>
      <Link href="/" className="btn btn-primary">
        Go to my jobs
      </Link>
    </div>
  );
}
