import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import * as amqp from "amqplib";
import { and, eq, isNull } from "drizzle-orm";

import { DatabaseService } from "../database/database.service";
import { outboxEvents, OutboxEvent } from "../ledger/ledger.schema";

const BATCH_SIZE = 50;

@Injectable()
export class OutboxPublisherService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxPublisherService.name);
  private readonly rabbitUrl: string;
  private readonly exchange: string;
  private readonly pollIntervalMs: number;
  private connection: amqp.ChannelModel | null = null;
  private channel: amqp.ConfirmChannel | null = null;
  private timer: NodeJS.Timeout | null = null;
  private processing = false;
  private stopped = false;
  private readonly returnedIds = new Set<string>();

  constructor(
    private readonly database: DatabaseService,
    config: ConfigService,
  ) {
    this.rabbitUrl = config.getOrThrow<string>("RABBITMQ_URL");
    this.exchange = config.get<string>("RABBITMQ_EXCHANGE", "bankflow.events");
    this.pollIntervalMs = Number(
      config.get<string>("OUTBOX_POLL_INTERVAL_MS", "5000"),
    );
  }

  onModuleInit(): void {
    this.timer = setInterval(() => void this.poll(), this.pollIntervalMs);
    void this.poll();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
    }
    const channel = this.channel;
    const connection = this.connection;
    this.channel = null;
    this.connection = null;
    try {
      await channel?.close();
    } catch {
      // ignore close errors during shutdown
    }
    try {
      await connection?.close();
    } catch {
      // ignore close errors during shutdown
    }
  }

  private async poll(): Promise<void> {
    if (this.processing || this.stopped) {
      return;
    }
    this.processing = true;

    try {
      const channel = await this.getChannel();
      const pending = await this.database.db
        .select()
        .from(outboxEvents)
        .where(isNull(outboxEvents.publishedAt))
        .orderBy(outboxEvents.createdAt)
        .limit(BATCH_SIZE);

      for (const event of pending) {
        if (this.stopped) {
          break;
        }

        let confirmed: boolean;
        try {
          confirmed = await this.publish(channel, event);
        } catch (error) {
          this.logger.error(
            `Failed to publish outbox event ${event.id}: ${errorMessage(error)}`,
          );
          this.resetConnection();
          return;
        }

        if (!confirmed) {
          // Unroutable or nacked: leave published_at NULL; next poll retries.
          return;
        }

        await this.database.db
          .update(outboxEvents)
          .set({ publishedAt: new Date() })
          .where(
            and(eq(outboxEvents.id, event.id), isNull(outboxEvents.publishedAt)),
          );
      }
    } catch (error) {
      this.logger.error(`Outbox poll failed: ${errorMessage(error)}`);
      this.resetConnection();
    } finally {
      this.processing = false;
    }
  }

  private async publish(
    channel: amqp.ConfirmChannel,
    event: OutboxEvent,
  ): Promise<boolean> {
    const routingKey = event.eventType;
    this.returnedIds.delete(event.id);

    const confirmed = await new Promise<boolean>((resolve) => {
      channel.publish(
        this.exchange,
        routingKey,
        Buffer.from(JSON.stringify(event.payload)),
        {
          persistent: true,
          mandatory: true,
          contentType: "application/json",
          messageId: event.id,
          type: routingKey,
          correlationId: event.transferId,
          appId: "ledger-service",
          timestamp: Math.floor(Date.now() / 1000),
        },
        (error) => {
          if (error) {
            this.logger.error(
              `Outbox event ${event.id} was not confirmed: ${errorMessage(error)}`,
            );
            resolve(false);
          } else {
            resolve(true);
          }
        },
      );
    });

    if (!confirmed) {
      return false;
    }

    if (this.returnedIds.has(event.id)) {
      this.returnedIds.delete(event.id);
      this.logger.warn(
        `Outbox event ${event.id} (${routingKey}) is unroutable; will retry`,
      );
      return false;
    }

    return true;
  }

  private async getChannel(): Promise<amqp.ConfirmChannel> {
    if (this.channel) {
      return this.channel;
    }

    if (!this.connection) {
      const connection = await amqp.connect(this.rabbitUrl);
      connection.on("error", (error) => {
        this.logger.error(
          `RabbitMQ connection error: ${errorMessage(error)}`,
        );
        if (this.connection === connection) {
          this.resetConnection();
        }
      });
      connection.on("close", () => {
        if (this.connection !== connection) {
          return;
        }
        if (!this.stopped) {
          this.logger.warn("RabbitMQ connection closed; will reconnect");
        }
        this.resetConnection();
      });
      this.connection = connection;
    }

    const channel = await this.connection.createConfirmChannel();
    channel.on("error", (error) => {
      this.logger.error(`RabbitMQ channel error: ${errorMessage(error)}`);
    });
    channel.on("close", () => {
      if (this.channel === channel) {
        this.channel = null;
      }
    });
    channel.on("return", (message: amqp.Message) => {
      const id = message.properties?.messageId;
      if (typeof id === "string") {
        this.returnedIds.add(id);
      }
    });

    await channel.assertExchange(this.exchange, "topic", { durable: true });
    this.channel = channel;
    return channel;
  }

  private resetConnection(): void {
    const channel = this.channel;
    const connection = this.connection;
    this.channel = null;
    this.connection = null;
    if (channel) {
      void channel.close().catch(() => undefined);
    }
    if (connection) {
      void connection.close().catch(() => undefined);
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
