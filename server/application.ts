import 'reflect-metadata';
import helmet from 'helmet';
import log4js from 'log4js';
import { json } from 'body-parser';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';

import { isVercel, MONGODB, SESSION_SECRET_KEY } from './configs/index.config';
import { AllExceptionsFilter } from './filters/all-exceptions.filter';
import { requestInfoLogger } from './utils/logger.util';
import { staticAssetsPath, assetsPath } from './utils/path.util';
import session from 'express-session';
import cookieParser from 'cookie-parser';
import userAgentMiddleware from './middlewares/user-agent.middleware';
import { RateLimitMiddleware } from './middlewares/rate-limit.middleware';
import MongoStore from 'connect-mongo';
import type { Type } from '@nestjs/common';

export async function createApplication(module: Type<any>) {
    const app = await NestFactory.create<NestExpressApplication>(module, { abortOnError: false, bodyParser: false });
    if (isVercel) app.set('trust proxy', 1);
    app.use(
        helmet({
            contentSecurityPolicy: false,
        })
    );
    const rateLimit = new RateLimitMiddleware();
    app.use(rateLimit.use.bind(rateLimit));
    app.use(userAgentMiddleware());
    app.use(cookieParser());
    app.use(
        session({
            secret: SESSION_SECRET_KEY,
            cookie: {
                httpOnly: true,
                sameSite: 'lax',
                secure: isVercel && process.env.BNB_VERCEL !== '1',
                maxAge: 1000 * 60 * 60 * 24 * 7, // 1 week
            },
            store: MongoStore.create({
                mongoUrl: MONGODB.uri,
                touchAfter: 24 * 3600, // time period in seconds
                mongoOptions: { maxPoolSize: 4, serverSelectionTimeoutMS: 5000 },
            }),
            saveUninitialized: false, // don't create session until something stored
            resave: false, //don't save session if unmodified
        })
    );
    if (isVercel) {
        // Rich text is sent as HTML in JSON; Chinese characters take multiple bytes in UTF-8.
        app.use(['/api/articles', '/api/drafts'], json({ limit: '2mb' }));
    }
    app.use(json({ limit: isVercel ? '64kb' : '20mb' }));
    if (!isVercel) {
        app.useStaticAssets(assetsPath, { prefix: '/static/' });
        app.useStaticAssets(staticAssetsPath, { prefix: '/static/' });
    }
    app.use(log4js.connectLogger(requestInfoLogger, { level: 'info' }));
    app.useGlobalFilters(new AllExceptionsFilter());
    return app;
}
