"use client";

import { useEffect, useState } from "react";
import { signIn, signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import { KeyRound, LogIn, Mail, ShieldAlert } from "lucide-react";
import { PasswordField, SubmitButton, TextField } from "@/components/form-controls";

export function LoginForm({
  initialError = null,
  clearSession = false,
}: {
  initialError?: string | null;
  clearSession?: boolean;
}) {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (clearSession) {
      void signOut({ redirect: false });
    }
  }, [clearSession]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const result = await signIn("credentials", {
        identifier,
        password,
        redirect: false,
      });

      if (!result || result.error) {
        if (result?.code === "RATE_LIMITED" || result?.error?.includes("RATE_LIMITED")) {
          setError("Too many failed login attempts from this network. Please wait 15 minutes and try again.");
        } else {
          setError(
            "Invalid email/username or password, or the account is disabled. After 5 wrong passwords an account is locked for 15 minutes."
          );
        }
        setLoading(false);
        return;
      }

      // "/" sends each role to its own home page (Admin: dashboard, others: Stock Lookup).
      router.push("/");
      router.refresh();
    } catch {
      setError("Unable to sign in right now. Please check your connection and try again.");
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate={false}>
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <TextField
        id="identifier"
        name="identifier"
        label="Email or username"
        type="text"
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoFocus
        required
        value={identifier}
        onChange={(e) => setIdentifier(e.target.value)}
        placeholder="you@company.com"
        leadingIcon={<Mail className="h-4 w-4" />}
      />

      <PasswordField
        id="password"
        name="password"
        label="Password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        placeholder="Enter your password"
        leadingIcon={<KeyRound className="h-4 w-4" />}
      />

      <SubmitButton loading={loading} loadingLabel="Signing in…" icon={<LogIn className="h-4 w-4" />}>
        Sign in
      </SubmitButton>
    </form>
  );
}
