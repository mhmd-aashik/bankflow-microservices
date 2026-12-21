import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as http from "node:http";
import { AddressInfo } from "node:net";
import request from "supertest";

import { AppModule } from "../src/app.module";
import { configureApp } from "../src/configure-app";

interface MockRequest {
  method?: string;
  url?: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

describe("API Gateway", () => {
  let app: INestApplication;
  let server: http.Server;
  let lastRequest: MockRequest | undefined;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", async () => {
        lastRequest = {
          method: req.method,
          url: req.url,
          headers: req.headers,
          body,
        };
        const correlationId = req.headers["x-correlation-id"];

        if (correlationId === "slow-corr") {
          await new Promise((resolve) => setTimeout(resolve, 400));
        }

        if (req.url?.includes("33333333-3333-4333-8333-333333333333")) {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              message: "Account not found",
              error: "Not Found",
              statusCode: 404,
            }),
          );
          return;
        }

        res.writeHead(req.method === "POST" ? 201 : 200, {
          "content-type": "application/json",
        });
        res.end(
          JSON.stringify({
            ok: true,
            method: req.method,
            url: req.url,
            correlationId,
            body: body ? JSON.parse(body) : null,
          }),
        );
      });
    });

    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const port = (server.address() as AddressInfo).port;
    const url = `http://127.0.0.1:${port}`;
    process.env.ACCOUNT_SERVICE_URL = url;
    process.env.LEDGER_SERVICE_URL = url;
    process.env.TRANSFER_SERVICE_URL = url;
    process.env.NOTIFICATION_SERVICE_URL = url;
    process.env.AUDIT_SERVICE_URL = url;
    process.env.UPSTREAM_TIMEOUT_MS = "200";

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  it("GET /health returns ok with correlation id", async () => {
    const res = await request(app.getHttpServer())
      .get("/health")
      .set("x-correlation-id", "health-corr")
      .expect(200);

    expect(res.body.status).toBe("ok");
    expect(res.headers["x-correlation-id"]).toBe("health-corr");
  });

  it("forwards correlation id and JSON response from upstream", async () => {
    const res = await request(app.getHttpServer())
      .get("/accounts/11111111-1111-4111-8111-111111111111")
      .set("x-correlation-id", "corr-123")
      .expect(200);

    expect(res.headers["x-correlation-id"]).toBe("corr-123");
    expect(res.body.correlationId).toBe("corr-123");
    expect(lastRequest?.headers["x-correlation-id"]).toBe("corr-123");
  });

  it("generates a correlation id when the incoming one is invalid", async () => {
    const res = await request(app.getHttpServer())
      .get("/accounts")
      .set("x-correlation-id", "invalid correlation id!!")
      .expect(200);

    expect(res.headers["x-correlation-id"]).toMatch(/^[A-Za-z0-9._-]{1,128}$/);
    expect(res.headers["x-correlation-id"]).not.toBe(
      "invalid correlation id!!",
    );
    expect(lastRequest?.headers["x-correlation-id"]).toBe(
      res.headers["x-correlation-id"],
    );
  });

  it("passes through upstream error status and body", async () => {
    const res = await request(app.getHttpServer())
      .get("/accounts/33333333-3333-4333-8333-333333333333")
      .expect(404);

    expect(res.body).toEqual({
      message: "Account not found",
      error: "Not Found",
      statusCode: 404,
    });
  });

  it("validates transfer requests and forwards valid ones", async () => {
    await request(app.getHttpServer())
      .post("/transfers")
      .send({
        fromAccountId: "22222222-2222-4222-8222-222222222222",
        toAccountId: "11111111-1111-4111-8111-111111111111",
        amount: 100,
      })
      .expect(400);

    await request(app.getHttpServer())
      .post("/transfers")
      .set("Idempotency-Key", "bad-body")
      .send({
        fromAccountId: "not-a-uuid",
        toAccountId: "11111111-1111-4111-8111-111111111111",
        amount: 0,
        extra: true,
      })
      .expect(400);

    const res = await request(app.getHttpServer())
      .post("/transfers")
      .set("Idempotency-Key", "key-1")
      .send({
        fromAccountId: "22222222-2222-4222-8222-222222222222",
        toAccountId: "11111111-1111-4111-8111-111111111111",
        amount: 100,
        currency: "USD",
      })
      .expect(201);

    expect(lastRequest?.headers["idempotency-key"]).toBe("key-1");
    expect(JSON.parse(lastRequest?.body ?? "{}")).toMatchObject({
      fromAccountId: "22222222-2222-4222-8222-222222222222",
      toAccountId: "11111111-1111-4111-8111-111111111111",
      amount: 100,
      currency: "USD",
    });
    expect(res.body.ok).toBe(true);
  });

  it("returns 504 when an upstream request times out", async () => {
    const res = await request(app.getHttpServer())
      .get("/accounts")
      .set("x-correlation-id", "slow-corr")
      .expect(504);

    expect(res.body.statusCode).toBe(504);
    expect(res.headers["x-correlation-id"]).toBe("slow-corr");
  });
});
