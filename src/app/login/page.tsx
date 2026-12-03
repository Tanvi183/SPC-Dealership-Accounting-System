import { redirect } from "next/navigation";
import { Lock } from "lucide-react";
import { auth } from "@/lib/auth";
import { homePathFor } from "@/lib/permissions";
import { AuthShell } from "@/components/auth-shell";
import { LoginForm } from "./login-form";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const isDisabledRedirect = error === "disabled";
  // The account's sessions were revoked (password reset, role change...): clear the old cookie.
  const isSignedOutRedirect = error === "signed-out";
  const clearSession = isDisabledRedirect || isSignedOutRedirect;

  const session = await auth();
  if (session?.user?.id && !clearSession) {
    redirect(homePathFor(session.user.role));
  }

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to manage inventory, sales, approvals and reports."
      footer={
        <span className="inline-flex items-center justify-center gap-1.5">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          Private system. Accounts are created by the Admin only.
        </span>
      }
    >
      <LoginForm
        initialError={
          isDisabledRedirect
            ? "Your account has been disabled or deactivated by an administrator."
            : isSignedOutRedirect
              ? "You were signed out because your password or access changed. Please sign in again."
              : null
        }
        clearSession={clearSession}
      />
    </AuthShell>
  );
}
