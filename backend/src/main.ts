import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module.js";
import { buildSpikeValidationPipe } from "./spike/spike.validation.js";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.useGlobalPipes(buildSpikeValidationPipe());

  const config = new DocumentBuilder()
    .setTitle("School Management SaaS (P0-12 spike)")
    .setVersion("0.0.0")
    .build();
  SwaggerModule.setup("api", app, () =>
    SwaggerModule.createDocument(app, config),
  );

  await app.listen(4000);
}

void bootstrap();
