"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { ArrowLeft, KeyRound, ShieldAlert } from "lucide-react";
import { PasswordField, SubmitButton } from "@/components/form-controls";
import { changePasswordAction } from "./actions";

export function ChangePasswordForm({ isForced = true }: { isForced?: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const formData = new FormData(event.currentTarget);
      const result = await changePasswordAction(formData);
      if (!result.ok) {
        setError(result.error ?? "Failed to update password.");
        return;
      }

      // Re-authenticate with new password so JWT clears mustChangePassword cleanly
      await signOut({ redirect: false });
      router.push("/login");
      router.refresh();
    } catch {
      setError("Unable to update password right now. Please check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <PasswordField
        id="currentPassword"
        name="currentPassword"
        label={isForced ? "Temporary password" : "Current password"}
        autoComplete="current-password"
        required
      />

      <PasswordField
        id="newPassword"
        name="newPassword"
        label="New password"
        autoComplete="new-password"
        required
        hint="At least 8 characters, with an uppercase letter, a lowercase letter and a number."
      />

      <PasswordField
        id="confirmPassword"
        name="confirmPassword"
        label="Confirm new password"
        autoComplete="new-password"
        required
      />

      <SubmitButton loading={loading} loadingLabel="Saving…" icon={<KeyRound className="h-4 w-4" />}>
        Save new password
      </SubmitButton>

      {!isForced && (
        <div className="text-center">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 transition hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to dashboard
          </Link>
        </div>
      )}
    </form>
  );
}
