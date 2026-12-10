import { AppModule } from './app.module';
import { createApplication } from './application';

let application: ReturnType<typeof createApplication> | undefined;
export function getApplication() {
    if (!application) {
        application = createApplication(AppModule).then(async (app) => {
            await app.init();
            return app;
        }).catch((err) => {
            application = undefined;
            throw err;
        });
    }
    return application;
}
