import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { homePathFor } from "@/lib/permissions";

export default async function HomePage() {
  const session = await auth();
  if (session?.user?.id) {
    redirect(homePathFor(session.user.role));
  }
  redirect("/login");
}
