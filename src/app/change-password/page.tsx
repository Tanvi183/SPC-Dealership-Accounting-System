import { KeyRound } from "lucide-react";
import { requireSession } from "@/lib/auth-guards";
import { AuthShell } from "@/components/auth-shell";
import { ChangePasswordForm } from "./change-password-form";

export default async function ChangePasswordPage() {
  const session = await requireSession({ allowMustChangePassword: true });
  const isForced = session.user.mustChangePassword;

  return (
    <AuthShell
      icon={<KeyRound className="h-5 w-5" />}
      title={isForced ? "Set your own password" : "Update your password"}
      subtitle={
        isForced
          ? "For security, replace your temporary password before you continue."
          : "Choose a new strong password. You will sign back in after saving."
      }
    >
      <ChangePasswordForm isForced={isForced} />
    </AuthShell>
  );
}
