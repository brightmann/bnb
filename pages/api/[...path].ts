import type { NextApiRequest, NextApiResponse } from 'next';

export const config = { api: { bodyParser: false, externalResolver: true, responseLimit: false } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
    try {
        // Nest's compiler emits the decorator metadata that its dependency injection uses.
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { getApplication } = require('../../dist-server/server/vercel');
        const app = await getApplication();
        const path = req.query.path;
        if (Array.isArray(path) && path.join('/') === 'feed') req.url = '/blog/rss';
        app.getHttpAdapter().getInstance()(req, res);
    } catch (err) {
        const failure = err instanceof Error ? err : new Error('Unknown startup failure');
        const flags = [
            'MONGODB_HOST',
            'MONGODB_USER',
            'MONGODB_DB_PASSWORD',
            'JWT_TOKEN_SECRET_KEY',
            'SESSION_SECRET_KEY',
            'BNB_ADMIN_PASSWORD',
        ];
        const missing = flags.filter((key) => !process.env[key]);
        const known =
            /^(?:Missing (?:or invalid bnb Atlas connection settings|production secret: [A-Z_]+|bnb admin initialization password)|Cannot find module '[a-zA-Z0-9_@./-]+')/.exec(
                failure.message
            );
        console.error('bnb API startup failed:', failure.name, known?.[0] || 'see sanitized stack', {
            missing,
            code: /^[A-Z][A-Z0-9_]+$/.test(String((failure as NodeJS.ErrnoException).code))
                ? (failure as NodeJS.ErrnoException).code
                : undefined,
        });
        res.status(503).json({ message: 'Blog API unavailable' });
    }
}
