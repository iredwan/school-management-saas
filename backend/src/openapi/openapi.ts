import type { INestApplication } from "@nestjs/common";
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from "@nestjs/swagger";
import { z } from "zod";
import {
  ErrorEnvelopeSchema,
  PageMetaSchema,
  PageQueryBaseSchema,
  PaginatedResponseSchema,
} from "@sms/contracts";
import type { AppConfig } from "../config/env.schema.js";

function jsonSchemaFor(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema) as Record<string, unknown>;
  delete json.$schema;
  return json;
}

/**
 * Shared OpenAPI components generated natively from the `@sms/contracts` Zod
 * schemas (P2-11): the standard error envelope and the pagination components.
 */
export function openApiComponents(): Record<string, Record<string, unknown>> {
  return {
    ErrorEnvelope: jsonSchemaFor(ErrorEnvelopeSchema),
    PageMeta: jsonSchemaFor(PageMetaSchema),
    PageQueryBase: jsonSchemaFor(PageQueryBaseSchema),
    PaginatedResponse: jsonSchemaFor(PaginatedResponseSchema),
  };
}

/** Builds the OpenAPI document from the Nest routes and Zod schemas. */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle("School Management SaaS API")
    .setDescription(
      "Multi-tenant School Management SaaS API. Business routes live under /api/v1; " +
        "success responses use the `{ data, meta: { requestId } }` envelope, errors use " +
        "`{ error: { code, message, fieldErrors? }, meta: { requestId } }` (schema ErrorEnvelope).",
    )
    .setVersion("1.0.0")
    .addCookieAuth("sms_sid", { type: "apiKey", in: "cookie" }, "session")
    .build();
  const document = SwaggerModule.createDocument(app, config);
  const generated = document.components?.schemas ?? {};
  document.components = {
    ...(document.components ?? {}),
    schemas: { ...openApiComponents(), ...generated },
  };
  return document;
}

/**
 * Serves Swagger UI at `/api/docs` (+ JSON at `/api/docs-json`) in
 * non-production environments only (P2-11, TRD §3.1).
 */
export function setupOpenApi(app: INestApplication, config: AppConfig): void {
  if (config.NODE_ENV === "production") return;
  SwaggerModule.setup("api/docs", app, () => createOpenApiDocument(app));
}
