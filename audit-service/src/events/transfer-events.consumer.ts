import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import * as amqp from "amqplib";

import { DatabaseService } from "../database/database.service";
import {
  auditLogs,
  TransferCompletedPayload,
} from "../audit/audit.schema";

const ROUTING_KEY = "transfer.completed.v1";

@Injectable()
export class TransferEventsConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TransferEventsConsumer.name);
  private readonly rabbitUrl: string;
  private readonly exchange: string;
  private readonly queue: string;
  private readonly dlq: string;
  private readonly maxRetries: number;
  private connection: amqp.ChannelModel | null = null;
  private channel: amqp.ConfirmChannel | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    private readonly database: DatabaseService,
    config: ConfigService,
  ) {
    this.rabbitUrl = config.getOrThrow<string>("RABBITMQ_URL");
    this.exchange = config.get<string>("RABBITMQ_EXCHANGE", "bankflow.events");
    this.queue = config.get<string>(
      "RABBITMQ_QUEUE",
      "audit.transfer.completed.v1",
    );
    this.dlq = config.get<string>("RABBITMQ_DLQ", `${this.queue}.dlq`);
    this.maxRetries = Number(config.get<string>("MAX_RETRIES", "3"));
  }

  onModuleInit(): void {
    void this.connect();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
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

  private async connect(): Promise<void> {
    if (this.stopped) {
      return;
    }

    try {
      const connection = await amqp.connect(this.rabbitUrl);
      connection.on("error", (error) => {
        this.logger.error(`RabbitMQ connection error: ${errorMessage(error)}`);
      });
      connection.on("close", () => {
        if (this.connection !== connection) {
          return;
        }
        this.connection = null;
        this.channel = null;
        if (!this.stopped) {
          this.logger.warn("RabbitMQ connection closed; reconnecting");
          this.scheduleReconnect();
        }
      });

      const channel = await connection.createConfirmChannel();
      channel.on("error", (error) => {
        this.logger.error(`RabbitMQ channel error: ${errorMessage(error)}`);
      });
      channel.on("close", () => {
        if (this.channel !== channel) {
          return;
        }
        this.channel = null;
        if (!this.stopped) {
          this.logger.warn("RabbitMQ channel closed; reconnecting");
          if (this.connection === connection) {
            this.connection = null;
            void connection.close().catch(() => undefined);
          }
          this.scheduleReconnect();
        }
      });

      await channel.assertExchange(this.exchange, "topic", { durable: true });
      await channel.assertQueue(this.queue, { durable: true });
      await channel.bindQueue(this.queue, this.exchange, ROUTING_KEY);
      await channel.assertQueue(this.dlq, { durable: true });
      await channel.prefetch(1);

      this.connection = connection;
      this.channel = channel;

      await channel.consume(
        this.queue,
        (message) => {
          if (message) {
            void this.handleMessage(channel, message);
          }
        },
        { noAck: false },
      );

      this.logger.log(`Consuming ${ROUTING_KEY} from queue ${this.queue}`);
    } catch (error) {
      this.logger.error(`RabbitMQ consumer connect failed: ${errorMessage(error)}`);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) {
      return;
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, 2000);
  }

  private async handleMessage(
    channel: amqp.ConfirmChannel,
    message: amqp.ConsumeMessage,
  ): Promise<void> {
    const eventId = message.properties.messageId;
    const retries = Number(message.properties.headers?.["x-retry-count"] ?? 0);

    try {
      if (!eventId) {
        throw new Error("Missing eventId (messageId)");
      }
      const payload = parseTransferCompletedPayload(message.content);

      // Commit to the database before acknowledging the message.
      const inserted = await this.database.db
        .insert(auditLogs)
        .values({
          eventId,
          eventType: message.properties.type ?? ROUTING_KEY,
          ...payload,
          payload,
        })
        .onConflictDoNothing({ target: auditLogs.eventId })
        .returning({ id: auditLogs.id });

      channel.ack(message);
      if (inserted.length > 0) {
        this.logger.log(
          `Recorded event ${eventId} (transfer ${payload.transferId})`,
        );
      } else {
        this.logger.log(`Duplicate event ${eventId} ignored`);
      }
    } catch (error) {
      await this.handleFailure(channel, message, eventId, retries, error);
    }
  }

  private async handleFailure(
    channel: amqp.ConfirmChannel,
    message: amqp.ConsumeMessage,
    eventId: string | undefined,
    retries: number,
    error: unknown,
  ): Promise<void> {
    const headers = (message.properties.headers ?? {}) as Record<
      string,
      unknown
    >;
    const reason = errorMessage(error);

    try {
      if (retries < this.maxRetries) {
        const nextRetries = retries + 1;
        await this.publishConfirmed(channel, this.queue, message, {
          ...headers,
          "x-retry-count": nextRetries,
          "x-last-error": reason,
        });
        channel.ack(message);
        this.logger.warn(
          `Retrying event ${eventId ?? "unknown"} (${nextRetries}/${this.maxRetries}): ${reason}`,
        );
        return;
      }

      await this.publishConfirmed(channel, this.dlq, message, {
        ...headers,
        "x-retry-count": retries,
        "x-last-error": reason,
        "x-original-queue": this.queue,
      });
      channel.ack(message);
      this.logger.error(
        `Event ${eventId ?? "unknown"} moved to DLQ ${this.dlq} after ${retries} retries: ${reason}`,
      );
    } catch (publishError) {
      this.logger.error(
        `Failed to route failed event ${eventId ?? "unknown"}: ${errorMessage(publishError)}`,
      );
      try {
        channel.nack(message, false, true);
      } catch {
        // connection likely closed; broker will redeliver unacked message
      }
    }
  }

  private publishConfirmed(
    channel: amqp.ConfirmChannel,
    queue: string,
    message: amqp.ConsumeMessage,
    headers: Record<string, unknown>,
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      channel.sendToQueue(
        queue,
        message.content,
        {
          persistent: true,
          contentType: message.properties.contentType ?? "application/json",
          messageId: message.properties.messageId,
          type: message.properties.type,
          correlationId: message.properties.correlationId,
          appId: message.properties.appId,
          timestamp: message.properties.timestamp,
          headers,
        },
        (error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        },
      );
    });
  }
}

function parseTransferCompletedPayload(
  content: Buffer,
): TransferCompletedPayload {
  const payload = JSON.parse(content.toString()) as Partial<TransferCompletedPayload>;
  if (
    typeof payload.transferId !== "string" ||
    typeof payload.fromAccountId !== "string" ||
    typeof payload.toAccountId !== "string" ||
    typeof payload.amount !== "number" ||
    !Number.isSafeInteger(payload.amount) ||
    payload.amount <= 0 ||
    typeof payload.currency !== "string"
  ) {
    throw new Error("Invalid transfer.completed.v1 payload");
  }
  return payload as TransferCompletedPayload;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
