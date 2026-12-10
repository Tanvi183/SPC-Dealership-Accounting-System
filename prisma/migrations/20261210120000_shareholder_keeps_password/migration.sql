-- Shareholders keep the password the Admin sets for them (no forced change at sign-in).
-- Clears the pending forced change of existing shareholder accounts so they can sign in directly.
UPDATE "users" SET "must_change_password" = false WHERE "role" = 'SHAREHOLDER' AND "must_change_password" = true;
