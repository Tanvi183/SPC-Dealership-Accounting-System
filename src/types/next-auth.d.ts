import type { Role } from "@prisma/client";
import "next-auth";
import "next-auth/jwt";

declare module "next-auth" {
  interface User {
    id: string;
    role: Role;
    mustChangePassword: boolean;
    username?: string | null;
    sessionVersion?: number;
  }

  interface Session {
    user: {
      id: string;
      name: string;
      email: string;
      role: Role;
      mustChangePassword: boolean;
      username?: string | null;
      sessionVersion?: number;
    };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string;
    role: Role;
    mustChangePassword: boolean;
    username?: string | null;
    lastActivityAt?: number;
    /** Must equal users.session_version; bumped on password reset, disable, delete and role change. */
    sessionVersion?: number;
  }
}
