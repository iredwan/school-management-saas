import { createParamDecorator } from "@nestjs/common";
import { ClsServiceManager } from "nestjs-cls";
import {
  CTX_PLATFORM_MODE,
  CTX_SCHOOL_ID,
} from "../context/context.constants.js";

export interface CurrentTenantData {
  readonly schoolId?: string;
  readonly platformMode: boolean;
}

/**
 * Param decorator: the active tenant context derived from the session by
 * TenantGuard (never from request input — S-03).
 */
export const CurrentTenant = createParamDecorator((): CurrentTenantData => {
  const cls = ClsServiceManager.getClsService();
  return {
    schoolId: cls.get<string>(CTX_SCHOOL_ID),
    platformMode: cls.get<boolean>(CTX_PLATFORM_MODE) === true,
  };
});
