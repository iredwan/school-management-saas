import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import {
  CreateFeeStructureSchema,
  CreateFeeTypeSchema,
  CreateInvoiceSchema,
  FeeStructureListQuerySchema,
  FeeTypeListQuerySchema,
  GenerateInvoicesSchema,
  InvoiceListQuerySchema,
  PaymentListQuerySchema,
  RecordPaymentSchema,
  RejectPaymentSchema,
  UpdateFeeStructureSchema,
  UpdateFeeTypeSchema,
  UpdateInvoiceSchema,
  VerifyPaymentSchema,
  VoidInvoiceSchema,
  VoidPaymentSchema,
  type CreateFeeStructureInput,
  type CreateFeeTypeInput,
  type CreateInvoiceInput,
  type FeeStructure,
  type FeeStructureList,
  type FeeStructureListQuery,
  type FeeType,
  type FeeTypeList,
  type FeeTypeListQuery,
  type GenerateInvoicesInput,
  type GenerateInvoicesPreview,
  type GenerateInvoicesResult,
  type Invoice,
  type InvoiceList,
  type InvoiceListQuery,
  type Payment,
  type PaymentList,
  type PaymentListQuery,
  type RecordPaymentInput,
  type RejectPaymentInput,
  type UpdateFeeStructureInput,
  type UpdateFeeTypeInput,
  type UpdateInvoiceInput,
  type VerifyPaymentInput,
  type VoidInvoiceInput,
  type VoidPaymentInput,
} from "@sms/contracts";
import {
  CurrentTenant,
  type CurrentTenantData,
} from "../../common/decorators/current-tenant.decorator.js";
import {
  CurrentUser,
  type CurrentUserData,
} from "../../common/decorators/current-user.decorator.js";
import { Idempotent } from "../../common/decorators/idempotent.decorator.js";
import { RequirePermission } from "../../common/decorators/require-permission.decorator.js";
import {
  requireSchoolId,
  requireUserId,
  requireUuid,
  tenantCtxOf,
} from "../../common/http/tenant-helpers.js";
import { FeesService, type FinanceCaller } from "./fees.service.js";

function callerOf(user: CurrentUserData): FinanceCaller {
  return { userId: requireUserId(user) };
}

/**
 * Fees & payments endpoints (P10-02..P10-06, AppFlow §5.7, US-040..US-044).
 * Reads/writes split by the fixed permission keys: fee setup and invoices
 * need `fees.invoices.manage`; recording needs `fees.payments.record`;
 * verifying/rejecting `fees.payments.verify`; voiding `fees.payments.void`.
 */
@Controller()
export class FeesController {
  constructor(@Inject(FeesService) private readonly fees: FeesService) {}

  // -------------------------------------------------------------------------
  // Fee types
  // -------------------------------------------------------------------------

  @RequirePermission("fees.invoices.manage")
  @Get("fee-types")
  listFeeTypes(
    @Query({ schema: FeeTypeListQuerySchema }) query: FeeTypeListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<FeeTypeList> {
    return this.fees.listFeeTypes(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      query,
    );
  }

  @RequirePermission("fees.invoices.manage")
  @Post("fee-types")
  createFeeType(
    @Body({ schema: CreateFeeTypeSchema }) body: CreateFeeTypeInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<FeeType> {
    return this.fees.createFeeType(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      body,
    );
  }

  @RequirePermission("fees.invoices.manage")
  @Patch("fee-types/:id")
  updateFeeType(
    @Param("id") id: string,
    @Body({ schema: UpdateFeeTypeSchema }) body: UpdateFeeTypeInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<FeeType> {
    return this.fees.updateFeeType(
      tenantCtxOf(tenant, user),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  // -------------------------------------------------------------------------
  // Fee structures
  // -------------------------------------------------------------------------

  @RequirePermission("fees.invoices.manage")
  @Get("fee-structures")
  listFeeStructures(
    @Query({ schema: FeeStructureListQuerySchema })
    query: FeeStructureListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<FeeStructureList> {
    return this.fees.listFeeStructures(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      query,
    );
  }

  @RequirePermission("fees.invoices.manage")
  @Post("fee-structures")
  createFeeStructure(
    @Body({ schema: CreateFeeStructureSchema })
    body: CreateFeeStructureInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<FeeStructure> {
    return this.fees.createFeeStructure(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      body,
    );
  }

  @RequirePermission("fees.invoices.manage")
  @Patch("fee-structures/:id")
  updateFeeStructure(
    @Param("id") id: string,
    @Body({ schema: UpdateFeeStructureSchema })
    body: UpdateFeeStructureInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<FeeStructure> {
    return this.fees.updateFeeStructure(
      tenantCtxOf(tenant, user),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  // -------------------------------------------------------------------------
  // Invoices
  // -------------------------------------------------------------------------

  @RequirePermission("fees.invoices.manage")
  @Get("invoices")
  listInvoices(
    @Query({ schema: InvoiceListQuerySchema }) query: InvoiceListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<InvoiceList> {
    return this.fees.listInvoices(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      query,
    );
  }

  @RequirePermission("fees.invoices.manage")
  @Post("invoices/generate/preview")
  @HttpCode(200)
  generatePreview(
    @Body({ schema: GenerateInvoicesSchema }) body: GenerateInvoicesInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<GenerateInvoicesPreview> {
    return this.fees.generatePreview(tenantCtxOf(tenant, user), body);
  }

  @RequirePermission("fees.invoices.manage")
  @Idempotent()
  @Post("invoices/generate")
  @HttpCode(200)
  generateInvoices(
    @Body({ schema: GenerateInvoicesSchema }) body: GenerateInvoicesInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<GenerateInvoicesResult> {
    return this.fees.generateInvoices(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      body,
    );
  }

  @RequirePermission("fees.invoices.manage")
  @Post("invoices")
  createInvoice(
    @Body({ schema: CreateInvoiceSchema }) body: CreateInvoiceInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Invoice> {
    return this.fees.createInvoice(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      body,
    );
  }

  @RequirePermission("fees.invoices.manage")
  @Get("invoices/:id")
  getInvoice(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Invoice> {
    return this.fees.getInvoice(tenantCtxOf(tenant, user), requireUuid(id));
  }

  @RequirePermission("fees.invoices.manage")
  @Patch("invoices/:id")
  updateInvoice(
    @Param("id") id: string,
    @Body({ schema: UpdateInvoiceSchema }) body: UpdateInvoiceInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Invoice> {
    return this.fees.updateInvoice(
      tenantCtxOf(tenant, user),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("fees.invoices.manage")
  @Post("invoices/:id/void")
  @HttpCode(200)
  voidInvoice(
    @Param("id") id: string,
    @Body({ schema: VoidInvoiceSchema }) body: VoidInvoiceInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Invoice> {
    return this.fees.voidInvoice(
      tenantCtxOf(tenant, user),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  // -------------------------------------------------------------------------
  // Payments
  // -------------------------------------------------------------------------

  @RequirePermission("fees.payments.record")
  @Get("payments")
  listPayments(
    @Query({ schema: PaymentListQuerySchema }) query: PaymentListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<PaymentList> {
    return this.fees.listPayments(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      query,
    );
  }

  @RequirePermission("fees.payments.record")
  @Idempotent()
  @Post("payments")
  recordPayment(
    @Body({ schema: RecordPaymentSchema }) body: RecordPaymentInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Payment> {
    return this.fees.recordPayment(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      body,
    );
  }

  @RequirePermission("fees.payments.record")
  @Get("payments/:id")
  getPayment(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Payment> {
    return this.fees.getPayment(tenantCtxOf(tenant, user), requireUuid(id));
  }

  @RequirePermission("fees.payments.verify")
  @Post("payments/:id/verify")
  @HttpCode(200)
  verifyPayment(
    @Param("id") id: string,
    @Body({ schema: VerifyPaymentSchema }) body: VerifyPaymentInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Payment> {
    return this.fees.verifyPayment(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("fees.payments.verify")
  @Post("payments/:id/reject")
  @HttpCode(200)
  rejectPayment(
    @Param("id") id: string,
    @Body({ schema: RejectPaymentSchema }) body: RejectPaymentInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Payment> {
    return this.fees.rejectPayment(
      tenantCtxOf(tenant, user),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("fees.payments.void")
  @Post("payments/:id/void")
  @HttpCode(200)
  voidPayment(
    @Param("id") id: string,
    @Body({ schema: VoidPaymentSchema }) body: VoidPaymentInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Payment> {
    return this.fees.voidPayment(
      tenantCtxOf(tenant, user),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }
}
