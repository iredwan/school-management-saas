import type { Request } from "express";
import type { AuthSession, User } from "../../generated/prisma/client.js";

/** Auth data attached to the request by SessionGuard. */
export interface AuthenticatedRequest extends Request {
  auth?: {
    readonly session: AuthSession;
    readonly user: User;
  };
}
