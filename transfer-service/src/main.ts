import "reflect-metadata";
import { Logger, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";

import { AppModule } from "./app.module";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const config = app.get(ConfigService);
  const port = config.get<number>("PORT", 4003);

  const swaggerConfig = new DocumentBuilder()
    .setTitle("BankFlow Transfer Service")
    .setDescription("Transfer orchestration API for BankFlow")
    .setVersion("0.1.0")
    .build();
  SwaggerModule.setup(
    "docs",
    app,
    SwaggerModule.createDocument(app, swaggerConfig),
  );

  await app.listen(port, "0.0.0.0");
  Logger.log(`Transfer Service listening on port ${port}`, "Bootstrap");
  Logger.log(
    `Swagger UI available at http://localhost:${port}/docs`,
    "Bootstrap",
  );
}

void bootstrap();
