import {
  BadGatewayException,
  GatewayTimeoutException,
  Injectable,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

export type Upstream =
  | "account"
  | "ledger"
  | "transfer"
  | "notification"
  | "audit";

export interface ProxyResult {
  status: number;
  body: unknown;
}

@Injectable()
export class ProxyService {
  private readonly baseUrls: Record<Upstream, string>;
  private readonly timeoutMs: number;

  constructor(config: ConfigService) {
    this.baseUrls = {
      account: stripTrailingSlash(
        config.get<string>(
          "ACCOUNT_SERVICE_URL",
          "http://account-service:4001",
        ),
      ),
      ledger: stripTrailingSlash(
        config.get<string>("LEDGER_SERVICE_URL", "http://ledger-service:4002"),
      ),
      transfer: stripTrailingSlash(
        config.get<string>(
          "TRANSFER_SERVICE_URL",
          "http://transfer-service:4003",
        ),
      ),
      notification: stripTrailingSlash(
        config.get<string>(
          "NOTIFICATION_SERVICE_URL",
          "http://notification-service:4004",
        ),
      ),
      audit: stripTrailingSlash(
        config.get<string>("AUDIT_SERVICE_URL", "http://audit-service:4005"),
      ),
    };
    this.timeoutMs = Number(config.get<string>("UPSTREAM_TIMEOUT_MS", "10000"));
  }

  async forward(
    upstream: Upstream,
    method: "GET" | "POST",
    path: string,
    options: {
      correlationId?: string;
      idempotencyKey?: string;
      body?: unknown;
    } = {},
  ): Promise<ProxyResult> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (options.correlationId) {
      headers["x-correlation-id"] = options.correlationId;
    }
    if (options.idempotencyKey) {
      headers["idempotency-key"] = options.idempotencyKey;
    }

    let body: string | undefined;
    if (options.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(options.body);
    }

    let response: Response;
    try {
      response = await fetch(`${this.baseUrls[upstream]}${path}`, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      if (isTimeout(error)) {
        throw new GatewayTimeoutException(
          `Upstream ${upstream} request timed out`,
        );
      }
      throw new BadGatewayException(`Upstream ${upstream} unavailable`);
    }

    const text = await response.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    return { status: response.status, body: parsed };
  }
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function isTimeout(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const name = (error as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}
