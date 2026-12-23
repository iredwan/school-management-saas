import { Body, Controller, Inject, Module, Post } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Logger, LoggerModule } from "nestjs-pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REQUEST_ID_HEADER, requestIdMiddleware } from "../http/request-id.js";
import { buildPinoHttpOptions, REDACT_CENSOR } from "./logging.js";

// P2-02: pino logging with redaction + request-id correlation. Runs against a
// real HTTP listener (fetch) with an in-memory pino destination.

const lines: string[] = [];
const captureStream = {
  write(chunk: string): void {
    lines.push(chunk);
  },
};

const SECRET_PASSWORD = "«FREEPI_SECRET:SECRET_475»";
const SECRET_OTP = "«FREEPI_SECRET:SECRET_476»";
const SECRET_TOKEN = "«FREEPI_SECRET:SECRET_477»";
const SECRET_AUTH = "Bearer «FREEPI_SECRET:SECRET_478»";
const SECRET_COOKIE = "sms_sid=cookie-secret-value";

@Controller("probe")
class ProbeController {
  constructor(@Inject(Logger) private readonly logger: Logger) {}

  @Post()
  create(@Body() body: Record<string, unknown>): { ok: boolean } {
    // Deliberately careless logging: redaction must scrub every secret.
    this.logger.log(
      {
        req: { headers: { authorization: SECRET_AUTH, cookie: SECRET_COOKIE } },
        password: SECRET_PASSWORD,
        otp: SECRET_OTP,
        token: SECRET_TOKEN,
        nested: { password: SECRET_PASSWORD },
        bodyReceived: body,
      },
      "logging-snapshot-probe",
    );
    return { ok: true };
  }
}

@Controller("quiet")
class QuietController {
  @Post()
  create(): { ok: boolean } {
    return { ok: true };
  }
}

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: buildPinoHttpOptions({
        level: "info",
        destination: captureStream,
      }),
    }),
  ],
  controllers: [ProbeController, QuietController],
})
class ProbeModule {}

describe("P2-02: pino logging, redaction and request ids", () => {
  let baseUrl: string;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ProbeModule],
    }).compile();
    const app = moduleRef.createNestApplication();
    app.use(requestIdMiddleware);
    await app.listen(0);
    baseUrl = `http://127.0.0.1:${new URL(await app.getUrl()).port}`;
    close = () => app.close();
  });

  afterAll(async () => {
    await close();
  });

  it("emits JSON log lines with no cookie/authorization/password/otp/token values", async () => {
    lines.length = 0;
    const res = await fetch(`${baseUrl}/probe`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: SECRET_AUTH,
        cookie: SECRET_COOKIE,
      },
      body: JSON.stringify({
        password: SECRET_PASSWORD,
        otp: SECRET_OTP,
        token: SECRET_TOKEN,
      }),
    });
    expect(res.status).toBe(201);
    const requestId = res.headers.get("x-request-id");
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);

    const output = lines.join("");
    expect(output).toContain("logging-snapshot-probe");
    // Every parsed line is valid JSON (pino NDJSON).
    for (const line of lines.join("").split("\n").filter(Boolean)) {
      expect(() => JSON.parse(line) as unknown).not.toThrow();
    }
    // No secret value ever reaches the log stream.
    for (const secret of [
      SECRET_PASSWORD,
      SECRET_OTP,
      SECRET_TOKEN,
      SECRET_AUTH,
      SECRET_COOKIE,
      "cookie-secret-value",
    ]) {
      expect(output).not.toContain(secret);
    }
    // ...but the redaction markers and request id are present.
    expect(output).toContain(REDACT_CENSOR);
    expect(output).toContain(requestId ?? "");
    // The automatic request/response log line carries the same request id.
    const jsonLines = lines
      .join("")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const requestCompleted = jsonLines.find(
      (entry) => entry.msg === "request completed",
    );
    expect(requestCompleted?.requestId).toBe(requestId);
  });

  it("reuses a valid incoming X-Request-Id on the response and in logs", async () => {
    lines.length = 0;
    const incoming = "client-req-id-1234";
    const res = await fetch(`${baseUrl}/quiet`, {
      method: "POST",
      headers: { [REQUEST_ID_HEADER]: incoming },
    });
    expect(res.status).toBe(201);
    expect(res.headers.get("x-request-id")).toBe(incoming);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(lines.join("")).toContain(incoming);
  });

  it("replaces an invalid incoming X-Request-Id with a generated UUID", async () => {
    const res = await fetch(`${baseUrl}/quiet`, {
      method: "POST",
      headers: { [REQUEST_ID_HEADER]: "bad id with spaces" },
    });
    const id = res.headers.get("x-request-id");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(id).not.toBe("bad id with spaces");
  });
});
