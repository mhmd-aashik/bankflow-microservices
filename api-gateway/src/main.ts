import "reflect-metadata";
import { Logger, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";

import { AppModule } from "./app.module";
import { correlationIdMiddleware } from "./correlation-id.middleware";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.use(correlationIdMiddleware);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const config = app.get(ConfigService);
  const port = config.get<number>("PORT", 4000);

  const swaggerConfig = new DocumentBuilder()
    .setTitle("BankFlow API Gateway")
    .setDescription("HTTP gateway routing to BankFlow microservices")
    .setVersion("0.1.0")
    .build();
  SwaggerModule.setup(
    "docs",
    app,
    SwaggerModule.createDocument(app, swaggerConfig),
  );

  await app.listen(port, "0.0.0.0");
  Logger.log(`API Gateway listening on port ${port}`, "Bootstrap");
  Logger.log(
    `Swagger UI available at http://localhost:${port}/docs`,
    "Bootstrap",
  );
}

void bootstrap();
