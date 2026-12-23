import { createParamDecorator } from "@nestjs/common";
import type { Role } from "@sms/contracts";
import { ClsServiceManager } from "nestjs-cls";
import {
  CTX_PLATFORM_MODE,
  CTX_ROLE,
  CTX_SCHOOL_ID,
  CTX_USER_ID,
} from "../context/context.constants.js";

export interface CurrentUserData {
  readonly userId?: string;
  readonly schoolId?: string;
  readonly role?: Role;
  readonly platformMode: boolean;
}

/**
 * Param decorator: the authenticated user/tenant context of the current
 * request (populated by SessionGuard/TenantGuard; never from request input).
 */
export const CurrentUser = createParamDecorator((): CurrentUserData => {
  const cls = ClsServiceManager.getClsService();
  return {
    userId: cls.get<string>(CTX_USER_ID),
    schoolId: cls.get<string>(CTX_SCHOOL_ID),
    role: cls.get<Role>(CTX_ROLE),
    platformMode: cls.get<boolean>(CTX_PLATFORM_MODE) === true,
  };
});
