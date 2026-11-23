import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SpikeDiModule } from "./spike-di.module.js";

describe("P0-13 spike: supertest e2e over app.init() + getHttpServer()", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [SpikeDiModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /spike/di?name=supertest returns 200 with the token-injected greeting", async () => {
    const res = await request(app.getHttpServer())
      .get("/spike/di?name=supertest")
      .expect(200)
      .expect("Content-Type", /json/);
    expect(res.body).toEqual({ message: "Hello, supertest" });
  });

  it("falls back to the default name when the query is absent", async () => {
    await request(app.getHttpServer())
      .get("/spike/di")
      .expect(200)
      .expect({ message: "Hello, world" });
  });
});
