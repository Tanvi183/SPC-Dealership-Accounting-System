import type { NextAuthConfig } from "next-auth";
import type { Role } from "@prisma/client";

const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes of inactivity

/**
 * Edge-compatible Auth.js base configuration used by middleware.
 * Credentials provider & live DB checks live in src/lib/auth.ts and src/lib/auth-guards.ts.
 */
export const authConfig: NextAuthConfig = {
  trustHost: true,
  // Pinned: otherwise Auth.js takes the path of AUTH_URL (e.g. ".../login") as its base path and
  // answers every /api/auth/* request with "Bad request.", which makes sign-in impossible.
  basePath: "/api/auth",
  pages: {
    signIn: "/login",
  },
  session: {
    strategy: "jwt",
    maxAge: 60 * 30, // 30 minutes inactivity timeout
    updateAge: 60 * 5, // refresh rolling activity every 5 minutes
  },
  providers: [],
  callbacks: {
    jwt({ token, user, trigger, session }) {
      const now = Date.now();

      if (user) {
        token.id = user.id as string;
        token.role = user.role as Role;
        token.mustChangePassword = Boolean(user.mustChangePassword);
        token.username = user.username ?? null;
        token.sessionVersion = user.sessionVersion ?? 0;
        token.lastActivityAt = now;
        return token;
      }

      if (token.lastActivityAt && now - token.lastActivityAt > IDLE_TIMEOUT_MS) {
        return {
          ...token,
          id: "",
        };
      }

      token.lastActivityAt = now;

      if (trigger === "update" && session) {
        if (typeof session.mustChangePassword === "boolean") {
          token.mustChangePassword = session.mustChangePassword;
        }
      }

      return token;
    },
    session({ session, token }) {
      if (!token?.id) {
        return {
          ...session,
          user: undefined as never,
        };
      }

      if (session.user) {
        session.user.id = token.id;
        session.user.role = token.role;
        session.user.mustChangePassword = Boolean(token.mustChangePassword);
        session.user.username = token.username ?? null;
        session.user.sessionVersion = token.sessionVersion ?? 0;
      }
      return session;
    },
  },
};
