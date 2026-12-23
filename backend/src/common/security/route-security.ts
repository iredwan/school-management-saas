import { RequestMethod } from "@nestjs/common";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { AUTHENTICATED_KEY } from "../decorators/authenticated.decorator.js";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator.js";
import { PERMISSION_KEY } from "../decorators/require-permission.decorator.js";

export interface RouteDescriptor {
  readonly controller: string;
  readonly handler: string;
  readonly method: string;
  readonly path: string;
  readonly isPublic: boolean;
  readonly authenticated: boolean;
  readonly permission?: string;
}

export interface ControllerLike {
  readonly metatype?: unknown;
}

function asPaths(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === "string");
  }
  return [];
}

function joinPath(controllerPath: string, handlerPath: string): string {
  const join = (a: string, b: string): string => {
    const left = a.replace(/\/+$/g, "");
    const right = b.replace(/^\/+/g, "");
    if (left === "" && right === "") return "/";
    return `${left.startsWith("/") || left === "" ? left : `/${left}`}/${right}`.replace(
      /\/+/g,
      "/",
    );
  };
  const path = join(controllerPath, handlerPath);
  return path === "" ? "/" : path;
}

/**
 * Enumerates controller route handlers with their security metadata (P2-12).
 * A handler qualifies as a route when it carries `@Get/@Post/...` metadata.
 */
export function describeRoutes(
  controllers: readonly ControllerLike[],
): RouteDescriptor[] {
  const routes: RouteDescriptor[] = [];
  for (const wrapper of controllers) {
    const metatype = wrapper.metatype;
    if (typeof metatype !== "function") continue;
    const ctor = metatype as { name: string; prototype?: object };
    const prototype = ctor.prototype;
    if (prototype === undefined) continue;

    const controllerPaths = asPaths(
      Reflect.getMetadata(PATH_METADATA, metatype),
    );
    if (controllerPaths.length === 0) controllerPaths.push("");
    const classPublic = Reflect.getMetadata(IS_PUBLIC_KEY, metatype) === true;
    const classPermission = Reflect.getMetadata(PERMISSION_KEY, metatype) as
      string | undefined;

    for (const name of Object.getOwnPropertyNames(prototype)) {
      if (name === "constructor") continue;
      const handler = (prototype as Record<string, unknown>)[name];
      if (typeof handler !== "function") continue;

      const pathMetadata = Reflect.getMetadata(
        PATH_METADATA,
        handler,
      ) as unknown;
      if (pathMetadata === undefined) continue;
      const methodMetadata = Reflect.getMetadata(METHOD_METADATA, handler) as
        number | undefined;
      const isPublic =
        classPublic || Reflect.getMetadata(IS_PUBLIC_KEY, handler) === true;
      const authenticated =
        isPublic ||
        Reflect.getMetadata(AUTHENTICATED_KEY, handler) === true ||
        Reflect.getMetadata(AUTHENTICATED_KEY, metatype) === true;
      const permission =
        (Reflect.getMetadata(PERMISSION_KEY, handler) as string | undefined) ??
        classPermission;

      for (const controllerPath of controllerPaths) {
        for (const handlerPath of asPaths(pathMetadata)) {
          routes.push({
            controller: ctor.name,
            handler: name,
            method:
              methodMetadata === undefined
                ? "ALL"
                : (RequestMethod[methodMetadata] ?? "ALL"),
            path: joinPath(controllerPath, handlerPath),
            isPublic,
            authenticated,
            ...(permission === undefined ? {} : { permission }),
          });
        }
      }
    }
  }
  return routes;
}

/**
 * A route is protected when it is `@Public()`, is `@Authenticated()`
 * (session required, no school permission key), or declares a permission key
 * (`@RequirePermission`). The global guards enforce these at runtime
 * (P3-06: Session/Csrf/VerifiedEmail/Permission; P5-02 extends with
 * TenantGuard); any other route would be reachable without security metadata
 * and fails this gate.
 */
export function findUnprotectedRoutes(
  routes: readonly RouteDescriptor[],
): RouteDescriptor[] {
  return routes.filter(
    (route) =>
      !route.isPublic &&
      !route.authenticated &&
      (route.permission === undefined || route.permission.trim() === ""),
  );
}
