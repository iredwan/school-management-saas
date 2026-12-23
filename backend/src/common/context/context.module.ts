import { Global, Module } from "@nestjs/common";
import { ClsModule } from "nestjs-cls";
import {
  REQUEST_ID_HEADER,
  resolveRequestId,
  type RequestWithId,
} from "../http/request-id.js";
import { CTX_IP, CTX_REQUEST_ID } from "./context.constants.js";
import { RequestContextService } from "./request-context.service.js";

/**
 * Request context module (P2-06): nestjs-cls middleware mounts one CLS store
 * per request and seeds it with the request id set by `requestIdMiddleware`
 * (or a generated one when the app is mounted without that middleware).
 * `RequestContextService` and the param decorators read from this store.
 */
@Global()
@Module({
  imports: [
    ClsModule.forRoot({
      global: true,
      middleware: {
        mount: true,
        generateId: false,
        setup: (cls, req: unknown) => {
          const request = req as RequestWithId;
          const id =
            request.requestId ??
            resolveRequestId(request.headers?.[REQUEST_ID_HEADER]);
          cls.set(CTX_REQUEST_ID, id);
          const ip = (req as { ip?: unknown }).ip;
          if (typeof ip === "string") cls.set(CTX_IP, ip);
        },
      },
    }),
  ],
  providers: [RequestContextService],
  exports: [RequestContextService],
})
export class RequestContextModule {}
