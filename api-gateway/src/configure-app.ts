import { INestApplication, ValidationPipe } from "@nestjs/common";

import { correlationIdMiddleware } from "./correlation-id.middleware";

export function configureApp(app: INestApplication): void {
  app.use(correlationIdMiddleware);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
