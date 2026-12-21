import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";

import { AppModule } from "./app.module";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();

  const config = app.get(ConfigService);
  const port = config.get<number>("PORT", 4004);

  const swaggerConfig = new DocumentBuilder()
    .setTitle("BankFlow Notification Service")
    .setDescription("Consumes transfer.completed.v1 events for notifications")
    .setVersion("0.1.0")
    .build();
  SwaggerModule.setup(
    "docs",
    app,
    SwaggerModule.createDocument(app, swaggerConfig),
  );

  await app.listen(port, "0.0.0.0");
  Logger.log(`Notification Service listening on port ${port}`, "Bootstrap");
  Logger.log(
    `Swagger UI available at http://localhost:${port}/docs`,
    "Bootstrap",
  );
}

void bootstrap();
