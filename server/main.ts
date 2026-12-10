import { Module } from '@nestjs/common';
import { AppModule } from './app.module';
import { APP_SERVER, isProdMode } from './configs/index.config';
import { createApplication } from './application';
import logger from './utils/logger.util';
import { SSRModule } from '@blog/client/server';

@Module({ imports: [AppModule, ...(isProdMode ? [SSRModule.forRoot()] : [])] })
class StandaloneApp {}

export async function bootstrap() {
    const app = await createApplication(StandaloneApp);
    return app.listen(APP_SERVER.port);
}

bootstrap().then(() => logger.info(`Blog running on port ${APP_SERVER.port}`));
