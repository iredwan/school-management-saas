-- P1-03 review fix: 05_Schema.md 3.1 defines `users.status` as `user_status`
-- (active | disabled). The initial auth-identity migration created the column
-- with the `school_status` enum by mistake. Convert it in place: the column
-- only ever carries the default 'active' (no school-only value can exist on a
-- user row), so the strict text cast is safe and fails loudly if it is not.
ALTER TABLE "users" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "users" ALTER COLUMN "status" TYPE "user_status" USING ("status"::text)::"user_status";
ALTER TABLE "users" ALTER COLUMN "status" SET DEFAULT 'active';
