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
        console.error('bnb API startup failed:', err instanceof Error ? err.name : 'UnknownError');
        res.status(503).json({ message: 'Blog API unavailable' });
    }
}
