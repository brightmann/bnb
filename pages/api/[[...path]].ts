import type { NextApiRequest, NextApiResponse } from 'next';
import { handleApi } from '@blog/cf/api';

export const config = { api: { bodyParser: { sizeLimit: '20mb' } } };

function cookiesOf(h?: string) {
    const out: Record<string, string> = {};
    (h || '').split(';').forEach((p) => {
        const i = p.indexOf('=');
        if (i < 0) return;
        const k = p.slice(0, i).trim();
        try {
            out[k] = decodeURIComponent(p.slice(i + 1).trim());
        } catch {
            out[k] = p.slice(i + 1).trim();
        }
    });
    return out;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
    const parts = ([] as string[]).concat((req.query.path as string[]) || []);
    const query: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.query)) if (k !== 'path') query[k] = Array.isArray(v) ? v[0] : (v as string);
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    query.__host = host ? `https://${host}` : '';
    const r = await handleApi({
        method: (req.method || 'GET').toUpperCase(),
        path: '/' + parts.join('/'),
        query,
        body: req.body,
        cookies: cookiesOf(req.headers.cookie),
        ip: ((req.headers['x-forwarded-for'] as string) || (req.headers['cf-connecting-ip'] as string) || '').split(',')[0].trim(),
        ua: (req.headers['user-agent'] as string) || '',
    });
    if (r.cookies?.length) res.setHeader('Set-Cookie', r.cookies);
    res.status(r.status);
    if (r.text !== undefined) {
        res.setHeader('Content-Type', r.contentType || 'text/plain; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(r.text);
    } else {
        res.setHeader('Cache-Control', 'no-store');
        res.json(r.json ?? null);
    }
}
