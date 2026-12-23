import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  PageMetaSchema,
  PageQuerySchema,
  paginatedSchema,
  type PageQuery,
} from "@sms/contracts";
import { AppError } from "../errors/app-error.js";
import { decodeCursor, encodeCursor } from "./cursor.js";
import {
  buildOrderBy,
  buildPageMeta,
  buildPageResult,
  containsPattern,
  escapeLike,
  paginationArgs,
  totalPagesFor,
} from "./pagination.js";

// P2-05: pagination query contract + helpers + signed cursor codec.

const StudentQuerySchema = PageQuerySchema([
  "name",
  "createdAt",
  "studentCode",
]);
type StudentQuery = PageQuery<readonly ["name", "createdAt", "studentCode"]>;

describe("P2-05: PageQuerySchema", () => {
  it("applies defaults for an empty query", () => {
    const query = StudentQuerySchema.parse({}) as StudentQuery;
    expect(query).toEqual({
      page: 1,
      pageSize: DEFAULT_PAGE_SIZE,
      sortOrder: "asc",
    });
  });

  it("coerces query-string values and trims search", () => {
    const query = StudentQuerySchema.parse({
      page: "3",
      pageSize: "50",
      search: "  rahim  ",
      sortBy: "name",
      sortOrder: "desc",
    }) as StudentQuery;
    expect(query).toEqual({
      page: 3,
      pageSize: 50,
      search: "rahim",
      sortBy: "name",
      sortOrder: "desc",
    });
  });

  it("treats empty query values as absent", () => {
    const query = StudentQuerySchema.parse({
      page: "",
      pageSize: "",
      search: "   ",
    }) as StudentQuery;
    expect(query.page).toBe(1);
    expect(query.pageSize).toBe(DEFAULT_PAGE_SIZE);
    expect(query.search).toBeUndefined();
  });

  it("accepts every allowed page size", () => {
    for (const size of PAGE_SIZES) {
      expect(
        (StudentQuerySchema.parse({ pageSize: String(size) }) as StudentQuery)
          .pageSize,
      ).toBe(size);
    }
  });

  it("rejects invalid page/pageSize/search values", () => {
    expect(StudentQuerySchema.safeParse({ page: "0" }).success).toBe(false);
    expect(StudentQuerySchema.safeParse({ page: "1.5" }).success).toBe(false);
    expect(StudentQuerySchema.safeParse({ pageSize: "20" }).success).toBe(
      false,
    );
    expect(StudentQuerySchema.safeParse({ search: "a" }).success).toBe(false);
    expect(
      StudentQuerySchema.safeParse({ search: "x".repeat(101) }).success,
    ).toBe(false);
  });

  it("rejects a sortBy outside the endpoint allow-list", () => {
    const result = StudentQuerySchema.safeParse({ sortBy: "passwordHash" });
    expect(result.success).toBe(false);
  });

  it("is strict: unknown query keys are rejected", () => {
    const result = StudentQuerySchema.safeParse({ schoolId: "other-school" });
    expect(result.success).toBe(false);
  });

  it("validates the paginated payload/PageMeta contracts", () => {
    expect(
      PageMetaSchema.safeParse({
        page: 1,
        pageSize: 25,
        totalItems: 0,
        totalPages: 0,
      }).success,
    ).toBe(true);
    const schema = paginatedSchema(PageMetaSchema);
    const parsed = schema.safeParse({
      items: [{ page: 1, pageSize: 25, totalItems: 1, totalPages: 1 }],
      page: 1,
      pageSize: 25,
      totalItems: 1,
      totalPages: 1,
    });
    expect(parsed.success).toBe(true);
    expect(
      schema.safeParse({ items: "nope", page: 1, pageSize: 25 }).success,
    ).toBe(false);
  });
});

describe("P2-05: pagination helpers", () => {
  it("computes totalPages (zero items → zero pages) and page meta", () => {
    expect(totalPagesFor(0, 25)).toBe(0);
    expect(totalPagesFor(1, 25)).toBe(1);
    expect(totalPagesFor(25, 25)).toBe(1);
    expect(totalPagesFor(26, 25)).toBe(2);
    expect(buildPageMeta(51, 2, 25)).toEqual({
      page: 2,
      pageSize: 25,
      totalItems: 51,
      totalPages: 3,
    });
  });

  it("builds a page result and Prisma skip/take", () => {
    expect(buildPageResult(["a"], 3, { page: 2, pageSize: 10 })).toEqual({
      items: ["a"],
      page: 2,
      pageSize: 10,
      totalItems: 3,
      totalPages: 1,
    });
    expect(paginationArgs({ page: 3, pageSize: 25 })).toEqual({
      skip: 50,
      take: 25,
    });
  });

  it("escapes LIKE wildcards so user input matches literally", () => {
    expect(escapeLike("50%_off\\now")).toBe("50\\%\\_off\\\\now");
    expect(escapeLike("normal name")).toBe("normal name");
    expect(containsPattern("a%b")).toBe("%a\\%b%");
  });

  it("builds a stable orderBy with the id tiebreaker", () => {
    expect(buildOrderBy("name", "asc", "createdAt")).toEqual([
      { name: "asc" },
      { id: "asc" },
    ]);
    expect(buildOrderBy(undefined, "desc", "createdAt")).toEqual([
      { createdAt: "desc" },
      { id: "desc" },
    ]);
  });
});

describe("P2-05: signed cursor codec", () => {
  const secret = "cursor-test-secret-".padEnd(40, "x");
  const payload = { createdAt: "2026-12-23T10:00:00.000Z", id: "uuid-1234" };

  it("round-trips a payload and produces a URL-safe token", () => {
    const token = encodeCursor(payload, secret);
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(token).not.toContain("=");
    expect(decodeCursor(token, secret)).toEqual(payload);
  });

  it("rejects malformed tokens with 400 VALIDATION_ERROR", () => {
    for (const bad of [
      "",
      "not-a-token",
      "a.b.c",
      ".",
      "abc.",
      ".abc",
      "x".repeat(3000),
    ]) {
      let error: unknown;
      try {
        decodeCursor(bad, secret);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(AppError);
      const appError = error as AppError;
      expect(appError.code).toBe("VALIDATION_ERROR");
      expect(appError.httpStatus).toBe(400);
    }
  });

  it("rejects a tampered payload or signature", () => {
    const token = encodeCursor(payload, secret);
    const [encoded, signature] = token.split(".") as [string, string];

    const tamperedPayload = Buffer.from(
      JSON.stringify({ createdAt: payload.createdAt, id: "other-school" }),
      "utf8",
    ).toString("base64url");
    expect(() =>
      decodeCursor(`${tamperedPayload}.${signature}`, secret),
    ).toThrow(AppError);

    const flipped = `${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`;
    expect(() => decodeCursor(`${encoded}.${flipped}`, secret)).toThrow(
      AppError,
    );
    expect(() =>
      decodeCursor(`${encoded}.${signature}`, "wrong-secret"),
    ).toThrow(AppError);
  });

  it("rejects a correctly signed token with an invalid payload shape", () => {
    const sign = (value: unknown): string => {
      const encoded = Buffer.from(JSON.stringify(value), "utf8").toString(
        "base64url",
      );
      // Sign with the same algorithm as the codec for invalid-shape tokens.
      const sig = createHmac("sha256", secret)
        .update(encoded)
        .digest("base64url");
      return `${encoded}.${sig}`;
    };
    expect(() => decodeCursor(sign({ id: "only-id" }), secret)).toThrow(
      AppError,
    );
    expect(() =>
      decodeCursor(sign({ createdAt: "not-a-date", id: "x" }), secret),
    ).toThrow(AppError);
    expect(() =>
      decodeCursor(
        sign({ createdAt: payload.createdAt, id: "x", extra: 1 }),
        secret,
      ),
    ).toThrow(AppError);
  });
});
