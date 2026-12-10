// API for the Cloudflare build. Same /api routes and JSON shapes as the original
// NestJS server, backed by Postgres (see db.ts). Used by pages/api/[[...path]].ts
// and called in-process by server-side rendering.
import { SignJWT, jwtVerify } from 'jose';
import { createHash, randomBytes, pbkdf2Sync, timingSafeEqual } from 'node:crypto';
import CryptoJS from 'crypto-js';
import sanitizeHtml from 'sanitize-html';
import { Db, Row, ensureSchema, openDb } from './db';

export interface ApiRequest {
    method: string;
    path: string; // without the /api prefix, e.g. /articles/abc
    query: Record<string, string>;
    body: any;
    cookies: Record<string, string>;
    ip: string;
    ua: string;
}

export interface ApiResponse {
    status: number;
    json?: any;
    text?: string;
    contentType?: string;
    cookies?: string[]; // full Set-Cookie header values
}

class HttpError extends Error {
    constructor(
        public status: number,
        message: string
    ) {
        super(message);
    }
}
const bad = (m: string) => new HttpError(400, m);
const notFound = (m = 'Not Found') => new HttpError(404, m);

const secret = () => {
    if (!process.env.JWT_TOKEN_SECRET_KEY) throw new Error('JWT_TOKEN_SECRET_KEY is not set');
    return new TextEncoder().encode(process.env.JWT_TOKEN_SECRET_KEY);
};

export const newId = () => {
    const t = Math.floor(Date.now() / 1000)
        .toString(16)
        .padStart(8, '0');
    return t + randomBytes(8).toString('hex');
};

// ---- password handling -------------------------------------------------
function hashPassword(pw: string) {
    const salt = randomBytes(12).toString('hex');
    const h = pbkdf2Sync(pw, salt, 60000, 32, 'sha256').toString('hex');
    return `pbkdf2$${salt}$${h}`;
}
function verifyPassword(pw: string, stored: string) {
    const [kind, salt, h] = (stored || '').split('$');
    if (kind !== 'pbkdf2' || !salt || !h) return false;
    const x = pbkdf2Sync(pw, salt, 60000, 32, 'sha256');
    const y = Buffer.from(h, 'hex');
    return x.length === y.length && timingSafeEqual(x, y);
}
// The browser sends the password AES-encrypted (client/libs/crypto-js); undo that.
function decryptClientPassword(str: string) {
    try {
        const s1 = str.slice(0, 16);
        const s2 = str.slice(str.length - 16);
        const key = str.slice(16, str.length - 16);
        return CryptoJS.AES.decrypt(key, s1 + s2).toString(CryptoJS.enc.Utf8);
    } catch {
        return '';
    }
}

// ---- tokens / cookies --------------------------------------------------
async function signToken(payload: Row, expires = '7d') {
    return new SignJWT(payload).setProtectedHeader({ alg: 'HS256' }).setExpirationTime(expires).sign(secret());
}
async function readToken(t?: string) {
    if (!t) return null;
    try {
        const { payload } = await jwtVerify(t, secret());
        return payload as any;
    } catch {
        return null;
    }
}
const cookie = (name: string, value: string, o: { maxAge?: number; httpOnly?: boolean } = {}) =>
    `${name}=${encodeURIComponent(value)}; Path=/; SameSite=Lax; Secure${o.httpOnly ? '; HttpOnly' : ''}${
        o.maxAge !== undefined ? `; Max-Age=${o.maxAge}` : ''
    }`;

interface Ctx {
    req: ApiRequest;
    db: Db;
    user: { id: string; roles: string[] } | null;
    params: string[];
}

const toInt = (v: any, d: number, min = 1, max = 1000) => {
    const n = parseInt(String(v ?? ''), 10);
    if (!Number.isFinite(n)) return d;
    return Math.min(max, Math.max(min, n));
};
const uaInfo = (ua: string) => {
    const b = /(Edg|Chrome|Firefox|Safari|OPR)\/([\d.]+)/.exec(ua);
    const o = /(Windows NT [\d.]+|Mac OS X [\d_.]+|Android [\d.]+|iPhone OS [\d_]+|Linux)/.exec(ua);
    return { browser: b ? `${b[1]} ${b[2]}` : 'unknown', os: o ? o[1].replace(/_/g, '.') : 'unknown' };
};
const iso = (v: any) => (v instanceof Date ? v.toISOString() : v);
const clean = (r: Row | undefined) => {
    if (!r) return r;
    const o: Row = { ...r };
    for (const k of Object.keys(o)) o[k] = iso(o[k]);
    return o;
};

function truncateString(str: string, maxLength = 180) {
    let result = '';
    let count = 0;
    for (const ch of str) {
        count += /[^\x00-\xff]/.test(ch) ? 2 : 1;
        if (count > maxLength) break;
        result += ch;
    }
    return result + '...';
}

// ---- config --------------------------------------------------------------
const DEFAULT_CONFIG = {
    siteTitle: 'blog of brite',
    siteMetaKeyWords: 'blog',
    siteMetaDescription: 'blog of brite',
    siteLogo: '/static/logo.svg',
    siteIcp: '',
    icpGovCn: '',
    github: 'https://github.com/brightmann',
    projectGithub: 'https://github.com/brightmann/bnb',
    siteDomain: '',
    email: '',
    git: '',
};

async function getConfig(db: Db) {
    const rows = await db.q(`SELECT data FROM bnb_config WHERE key='app-config'`);
    if (rows[0]) return { ...DEFAULT_CONFIG, ...rows[0].data };
    await db.q(`INSERT INTO bnb_config(key,data) VALUES('app-config',$1) ON CONFLICT DO NOTHING`, [DEFAULT_CONFIG]);
    return { ...DEFAULT_CONFIG };
}

// ---- helpers -------------------------------------------------------------
async function categoryMap(db: Db, ids: string[]) {
    const m = new Map<string, Row>();
    if (!ids.length) return m;
    const rows = await db.q(`SELECT * FROM bnb_category WHERE "_id" = ANY($1)`, [ids]);
    rows.forEach((r) => m.set(r._id, clean(r)!));
    return m;
}
const articleOut = (r: Row, cats: Map<string, Row>) => ({
    ...clean(r),
    category: cats.get(r.category) ?? r.category,
});

function requireRole(ctx: Ctx, ...roles: string[]) {
    if (!ctx.user) throw new HttpError(401, '请先登录');
    if (!ctx.user.roles.some((r) => roles.includes(r))) throw new HttpError(403, 'Forbidden');
}
const isAdmin = (ctx: Ctx) => !!ctx.user?.roles.includes('admin');

async function adjustCategoryCount(db: Db, id: string, delta: number) {
    await db.q(`UPDATE bnb_category SET "articleCount" = GREATEST(0, "articleCount" + $2) WHERE "_id"=$1`, [id, delta]);
}

// ---- articles ----------------------------------------------------------------
const MAX_CONTENT = 2_000_000;

const cleanArticleHtml = (html: string) =>
    sanitizeHtml(html, {
        allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img', 'iframe', 'figure', 'figcaption', 'video', 'source'],
        allowedAttributes: {
            ...sanitizeHtml.defaults.allowedAttributes,
            '*': ['class'],
            img: ['src', 'alt', 'width', 'height', 'loading'],
            iframe: ['src', 'title', 'width', 'height', 'allow', 'allowfullscreen', 'loading', 'referrerpolicy'],
            video: ['src', 'controls', 'poster', 'width', 'height', 'preload'],
            source: ['src', 'type'],
            td: ['colspan', 'rowspan'],
            th: ['colspan', 'rowspan', 'scope'],
        },
        allowedSchemes: ['https', 'mailto'],
        allowedSchemesByTag: { iframe: ['https'] },
        allowedIframeHostnames: [
            'www.youtube.com',
            'youtube.com',
            'www.youtube-nocookie.com',
            'youtube-nocookie.com',
            'player.youku.com',
            'videa.hu',
            'www.videa.hu',
        ],
        allowIframeRelativeUrls: false,
        allowProtocolRelative: false,
        transformTags: {
            iframe: (tagName, attribs) => ({
                tagName,
                attribs: {
                    ...attribs,
                    src: attribs.src?.startsWith('//') ? `https:${attribs.src}` : attribs.src || '',
                    loading: 'lazy',
                    referrerpolicy: 'strict-origin-when-cross-origin',
                },
            }),
        },
    });

function articleInput(body: any, partial = false) {
    const out: Row = {};
    if (body.title !== undefined || !partial) {
        const t = String(body.title ?? '').trim();
        if (!t || t.length > 200) throw bad('标题不能为空，且不能超过200个字符');
        out.title = t;
    }
    if (body.content !== undefined || !partial) {
        const c = String(body.content ?? '').trim();
        if (!c) throw bad('内容不能为空');
        if (c.length > MAX_CONTENT) throw bad('内容过长');
        out.content = c;
    }
    if (body.screenshot !== undefined) {
        const url = String(body.screenshot).trim();
        if (url && (url.length > 500 || !URL.canParse(url) || new URL(url).protocol !== 'https:'))
            throw bad('封面图片链接必须使用 HTTPS');
        out.screenshot = url;
    }
    if (body.category !== undefined || !partial) {
        if (!body.category) throw bad('请选择分类');
        out.category = String(body.category);
    }
    if (body.tags !== undefined) {
        if (!Array.isArray(body.tags) || body.tags.length > 10) throw bad('标签有误');
        out.tags = body.tags.map((t: any) => String(t).trim().toLowerCase().slice(0, 20)).filter(Boolean);
    }
    if (body.isDraft !== undefined) out.isDraft = !!body.isDraft;
    return out;
}

async function createArticle(db: Db, body: any) {
    const data = articleInput(body);
    const cat = await db.q(`SELECT 1 FROM bnb_category WHERE "_id"=$1`, [data.category]);
    if (!cat.length) throw bad('分类不存在');
    const id = body._id && /^[0-9a-f]{24}$/.test(body._id) ? body._id : newId();
    const rows = await db.q(
        `INSERT INTO bnb_article("_id",title,content,screenshot,category,tags,"isDraft")
         VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [
            id,
            data.title,
            data.content,
            data.screenshot ?? '',
            data.category,
            JSON.stringify(data.tags ?? []),
            !!data.isDraft,
        ]
    );
    await adjustCategoryCount(db, data.category, 1);
    return clean(rows[0]);
}

const routes: [string, RegExp, string[] | null, (c: Ctx) => Promise<ApiResponse | any>][] = [];
const route = (m: string, p: string, roles: string[] | null, fn: (c: Ctx) => Promise<any>) => {
    const re = new RegExp('^' + p.replace(/:[a-zA-Z]+/g, '([^/]+)') + '/?$');
    routes.push([m, re, roles, fn]);
};

route('POST', '/articles', ['admin'], async ({ db, req }) => createArticle(db, req.body ?? {}));

route('PUT', '/articles/:id', ['admin'], async (c) => {
    const { db, req } = c;
    const id = c.params[0];
    const data = articleInput(req.body ?? {}, true);
    const old = (await db.q(`SELECT * FROM bnb_article WHERE "_id"=$1`, [id]))[0];
    if (!old) {
        const d = await db.q(`SELECT 1 FROM bnb_draft WHERE "_id"=$1`, [id]);
        if (d.length) return createArticle(db, { _id: id, ...(req.body ?? {}) });
        throw bad('找不到该文章！');
    }
    const sets: string[] = [];
    const vals: unknown[] = [id];
    for (const [k, v] of Object.entries(data)) {
        vals.push(k === 'tags' ? JSON.stringify(v) : v);
        sets.push(`"${k}"=$${vals.length}`);
    }
    if (old.isDraft && data.isDraft === false) sets.push(`"createdAt"=now()`);
    sets.push(`"updatedAt"=now()`);
    const rows = await db.q(`UPDATE bnb_article SET ${sets.join(',')} WHERE "_id"=$1 RETURNING *`, vals);
    if (data.category && data.category !== old.category) {
        await adjustCategoryCount(db, old.category, -1);
        await adjustCategoryCount(db, data.category, 1);
    }
    return clean(rows[0]);
});

route('GET', '/articles', ['all'], async (c) => {
    const { db, req } = c;
    const page = toInt(req.query.page, 1, 1, 10000);
    const limit = toInt(req.query.limit, 10, 1, 1000);
    const conds = [`"isDeleted"=false`];
    const vals: unknown[] = [];
    if (!isAdmin(c) || req.query.isDraft === 'false') conds.push(`"isDraft"=false`);
    if (req.query.title) {
        vals.push(`%${req.query.title}%`);
        conds.push(`title ILIKE $${vals.length}`);
    }
    if (req.query.cid) {
        vals.push(req.query.cid);
        conds.push(`category=$${vals.length}`);
    }
    if (req.query.tag) {
        vals.push(req.query.tag.toLowerCase());
        conds.push(`tags ? $${vals.length}`);
    }
    const where = conds.join(' AND ');
    const total = (await db.q(`SELECT count(*)::int AS n FROM bnb_article WHERE ${where}`, vals))[0].n;
    const rows = await db.q(
        `SELECT * FROM bnb_article WHERE ${where} ORDER BY "createdAt" DESC, "_id" DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
        vals
    );
    const cats = await categoryMap(db, [...new Set(rows.map((r) => r.category))]);
    return {
        items: rows.map((r) => {
            const text = sanitizeHtml(r.content, { allowedTags: [], allowedAttributes: {} });
            const { content, ...rest } = articleOut(r, cats) as any;
            return { ...rest, summary: truncateString(text) };
        }),
        totalCount: total,
    };
});

route('GET', '/recentArticles', null, async ({ db }) => {
    const rows = await db.q(
        `SELECT * FROM bnb_article WHERE "isDraft"=false AND "isDeleted"=false ORDER BY random() LIMIT 3`
    );
    return rows.map((r) => clean({ ...r, content: cleanArticleHtml(r.content) }));
});

route('GET', '/articles/:id', ['all'], async (c) => {
    const { db } = c;
    const id = c.params[0];
    const row = (await db.q(`SELECT * FROM bnb_article WHERE "_id"=$1 AND "isDeleted"=false`, [id]))[0];
    // Unpublished drafts are only visible to the admin.
    if (!row || (row.isDraft && !isAdmin(c))) throw notFound('没有该文章');
    const ts = new Date(new Date().setHours(0, 0, 0, 0)).valueOf();
    const days: { timestamp: number; count: number }[] = row.dayReadings || [];
    const today = days.find((d) => d.timestamp === ts);
    if (today) today.count += 1;
    else {
        if (days.length >= 14) days.pop();
        days.push({ timestamp: ts, count: 1 });
    }
    await db.q(`UPDATE bnb_article SET "viewsCount"="viewsCount"+1, "dayReadings"=$2 WHERE "_id"=$1`, [
        id,
        JSON.stringify(days),
    ]);
    const cats = await categoryMap(db, [row.category]);
    const pub = isAdmin(c) ? '' : ' AND "isDraft"=false';
    // prev = next older post, next = next newer post (by publishing time)
    const older = (
        await db.q(
            `SELECT "_id",title FROM bnb_article WHERE "isDeleted"=false${pub} AND ("createdAt","_id") < ($1,$2) ORDER BY "createdAt" DESC,"_id" DESC LIMIT 1`,
            [row.createdAt, id]
        )
    )[0];
    const newer = (
        await db.q(
            `SELECT "_id",title FROM bnb_article WHERE "isDeleted"=false${pub} AND ("createdAt","_id") > ($1,$2) ORDER BY "createdAt" ASC,"_id" ASC LIMIT 1`,
            [row.createdAt, id]
        )
    )[0];
    return {
        ...articleOut(
            {
                ...row,
                content: isAdmin(c) ? row.content : cleanArticleHtml(row.content),
                viewsCount: row.viewsCount + 1,
                dayReadings: days,
            },
            cats
        ),
        prev: newer ?? null,
        next: older ?? null,
    };
});

route('DELETE', '/articles/:id', ['admin'], async ({ db, params }) => {
    const row = (await db.q(`DELETE FROM bnb_article WHERE "_id"=$1 RETURNING *`, [params[0]]))[0];
    if (!row) throw notFound();
    await adjustCategoryCount(db, row.category, -1);
    await db.q(`DELETE FROM bnb_comment WHERE article=$1`, [params[0]]);
    return null;
});

route('DELETE', '/articles', ['admin'], async ({ db, req }) => {
    const ids: string[] = req.body?.ids ?? [];
    if (!ids.length) throw bad('ids required');
    const rows = await db.q(`DELETE FROM bnb_article WHERE "_id"=ANY($1) RETURNING *`, [ids]);
    if (!rows.length) throw notFound('没有可删除的文章条目');
    for (const r of rows) await adjustCategoryCount(db, r.category, -1);
    await db.q(`DELETE FROM bnb_comment WHERE article=ANY($1)`, [ids]);
    return { deletedCount: rows.length };
});

// ---- categories ----------------------------------------------------------------
route('POST', '/categories', ['admin'], async ({ db, req }) => {
    const name = String(req.body?.name ?? '').trim();
    if (!name || name.length > 80) throw bad('分类名称有误');
    const max = (await db.q(`SELECT COALESCE(MAX("order"),0)::int AS m FROM bnb_category`))[0].m;
    return clean(
        (
            await db.q(`INSERT INTO bnb_category("_id",name,"order") VALUES($1,$2,$3) RETURNING *`, [
                newId(),
                name,
                max + 1,
            ])
        )[0]
    );
});
route('PUT', '/categories/:id', ['admin'], async ({ db, req, params }) => {
    const name = String(req.body?.name ?? '').trim();
    if (!name || name.length > 80) throw bad('分类名称有误');
    const row = (
        await db.q(`UPDATE bnb_category SET name=$2,"updatedAt"=now() WHERE "_id"=$1 RETURNING *`, [params[0], name])
    )[0];
    if (!row) throw notFound();
    return clean(row);
});
route('GET', '/categories', null, async ({ db, req }) => {
    const page = toInt(req.query.page, 1, 1, 10000);
    const limit = toInt(req.query.limit, 100, 1, 1000);
    const rows = await db.q(
        `SELECT * FROM bnb_category ORDER BY "order" ASC, "createdAt" ASC LIMIT ${limit} OFFSET ${(page - 1) * limit}`
    );
    return rows.map(clean);
});
route('GET', '/categories/:id', null, async ({ db, params }) => {
    const row = (await db.q(`SELECT * FROM bnb_category WHERE "_id"=$1`, [params[0]]))[0];
    return row ? clean(row) : null;
});
route('DELETE', '/categories/:id', ['admin'], async ({ db, params }) => {
    const used = (await db.q(`SELECT count(*)::int n FROM bnb_article WHERE category=$1`, [params[0]]))[0].n;
    if (used) throw bad('该分类下还有文章，无法删除');
    const row = (await db.q(`DELETE FROM bnb_category WHERE "_id"=$1 RETURNING *`, [params[0]]))[0];
    return row ? clean(row) : null;
});
route('DELETE', '/categories', ['admin'], async ({ db, req }) => {
    const ids: string[] = req.body?.ids ?? [];
    if (!ids.length) throw bad('ids required');
    const used = (await db.q(`SELECT count(*)::int n FROM bnb_article WHERE category=ANY($1)`, [ids]))[0].n;
    if (used) throw bad('所选分类下还有文章，无法删除');
    const rows = await db.q(`DELETE FROM bnb_category WHERE "_id"=ANY($1) RETURNING "_id"`, [ids]);
    return { deletedCount: rows.length };
});

// ---- drafts ---------------------------------------------------------------------
route('POST', '/drafts', ['admin'], async ({ db, req }) => {
    const id = req.body?._id && /^[0-9a-f]{24}$/.test(req.body._id) ? req.body._id : newId();
    return clean(
        (
            await db.q(`INSERT INTO bnb_draft("_id",data) VALUES($1,$2) RETURNING *`, [
                id,
                JSON.stringify(req.body?.data ?? {}),
            ])
        )[0]
    );
});
route('PUT', '/drafts/:id', ['admin'], async ({ db, req, params }) => {
    const rows = await db.q(
        `INSERT INTO bnb_draft("_id",data) VALUES($1,$2)
         ON CONFLICT ("_id") DO UPDATE SET data=EXCLUDED.data, "updatedAt"=now() RETURNING *`,
        [params[0], JSON.stringify(req.body?.data ?? {})]
    );
    return clean(rows[0]);
});
route('GET', '/drafts', ['admin'], async ({ db, req }) => {
    const page = toInt(req.query.page, 1, 1, 10000);
    const limit = toInt(req.query.limit, 10, 1, 1000);
    const type = req.query.type || 'article';
    const total = (await db.q(`SELECT count(*)::int n FROM bnb_draft WHERE type=$1`, [type]))[0].n;
    const rows = await db.q(
        `SELECT * FROM bnb_draft WHERE type=$1 ORDER BY "createdAt" DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
        [type]
    );
    return { items: rows.map(clean), totalCount: total };
});
route('GET', '/drafts/:id', ['admin'], async ({ db, params }) => {
    const row = (await db.q(`SELECT * FROM bnb_draft WHERE "_id"=$1`, [params[0]]))[0];
    if (!row) throw notFound('没有该草稿！');
    return clean(row);
});

// ---- config -----------------------------------------------------------------------
route('GET', '/configs', null, async ({ db }) => {
    const c = await getConfig(db);
    return c;
});
route('GET', '/configs/admin', ['admin'], async ({ db }) => getConfig(db));
route('PUT', '/configs', ['admin'], async ({ db, req }) => {
    const cur = await getConfig(db);
    const allowed = Object.keys(DEFAULT_CONFIG);
    const next: Row = { ...cur };
    for (const k of allowed) if (req.body && req.body[k] !== undefined) next[k] = String(req.body[k]);
    await db.q(
        `INSERT INTO bnb_config(key,data) VALUES('app-config',$1) ON CONFLICT (key) DO UPDATE SET data=EXCLUDED.data`,
        [next]
    );
    return next;
});
route('POST', '/email/test', ['admin'], async () => {
    throw bad('Email is not available on this deployment');
});

// ---- search -------------------------------------------------------------------------
route('GET', '/search', null, async ({ db, req }) => {
    const key = req.query.key;
    if (key) {
        const rows = await db.q(
            `SELECT "_id",title FROM bnb_article WHERE "isDraft"=false AND "isDeleted"=false AND title ILIKE $1 ORDER BY "createdAt" DESC LIMIT 20`,
            [`%${key}%`]
        );
        return { items: rows, totalCount: rows.length };
    }
    const rows = await db.q(
        `SELECT "_id",title FROM bnb_article WHERE "isDraft"=false AND "isDeleted"=false ORDER BY random() LIMIT 4`
    );
    return { items: rows, totalCount: rows.length };
});

// ---- comments ------------------------------------------------------------------------
route('POST', '/comments', ['user', 'admin'], async (c) => {
    const { db, req } = c;
    const b = req.body ?? {};
    const content = String(b.content ?? '').trim();
    if (!content || content.length > 500) throw bad('评论内容有误');
    const art = await db.q(`SELECT 1 FROM bnb_article WHERE "_id"=$1 AND "isDraft"=false`, [b.article]);
    if (!art.length) throw bad('[article]文章id为错误数据');
    const info = uaInfo(req.ua);
    const rows = await db.q(
        `INSERT INTO bnb_comment("_id",content,"parentId",reply,article,"user",browser,os,ip) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [newId(), content, b.parentId || null, b.reply || null, b.article, c.user!.id, info.browser, info.os, req.ip]
    );
    await db.q(`UPDATE bnb_article SET "commentCount"="commentCount"+1 WHERE "_id"=$1`, [b.article]);
    return clean(rows[0]);
});

async function userBrief(db: Db, ids: string[]) {
    const m = new Map<string, Row>();
    if (!ids.length) return m;
    const rows = await db.q(`SELECT "_id",username,avatar,type FROM bnb_user WHERE "_id"=ANY($1)`, [ids]);
    rows.forEach((r) => m.set(r._id, r));
    return m;
}

route('GET', '/comments', ['all'], async (c) => {
    const { db, req } = c;
    const page = toInt(req.query.page, 1, 1, 10000);
    const limit = toInt(req.query.limit, 10, 1, 1000);
    const articleId = req.query.articleId;
    const where = articleId ? `article=$1 AND "parentId" IS NULL AND reply IS NULL` : `true`;
    const vals = articleId ? [articleId] : [];
    const total = (await db.q(`SELECT count(*)::int n FROM bnb_comment WHERE ${where}`, vals))[0].n;
    const top = await db.q(
        `SELECT * FROM bnb_comment WHERE ${where} ORDER BY "createdAt" DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
        vals
    );
    const kids = top.length
        ? await db.q(`SELECT * FROM bnb_comment WHERE "parentId"=ANY($1) ORDER BY "createdAt" ASC`, [
              top.map((t) => t._id),
          ])
        : [];
    const all = [...top, ...kids];
    const users = await userBrief(db, [...new Set(all.map((x) => x.user))]);
    const byId = new Map(all.map((x) => [x._id, x]));
    const arts = await db.q(`SELECT "_id",title FROM bnb_article WHERE "_id"=ANY($1)`, [
        [...new Set(all.map((x) => x.article))],
    ]);
    const artMap = new Map(arts.map((a) => [a._id, a]));
    const shape = (x: Row): Row => {
        const rep = x.reply ? byId.get(x.reply) : null;
        return {
            ...clean(x),
            article: artMap.get(x.article) ?? x.article,
            user: users.get(x.user) ?? null,
            reply: rep ? { ...clean(rep), user: users.get(rep.user) ?? null } : null,
            isCanDeleted: !!c.user && x.user === c.user.id,
        };
    };
    return {
        items: top.map((t) => ({ ...shape(t), comments: kids.filter((k) => k.parentId === t._id).map(shape) })),
        totalCount: total,
    };
});
route('GET', '/comments/:id', ['admin'], async ({ db, params }) => {
    const row = (await db.q(`SELECT * FROM bnb_comment WHERE "_id"=$1`, [params[0]]))[0];
    return row ? clean(row) : null;
});
route('DELETE', '/comments/:id', ['user', 'admin'], async (c) => {
    const row = (await c.db.q(`SELECT * FROM bnb_comment WHERE "_id"=$1`, [c.params[0]]))[0];
    if (!row) return null;
    if (!isAdmin(c) && row.user !== c.user!.id) return null;
    await c.db.q(`DELETE FROM bnb_comment WHERE "_id"=$1`, [row._id]);
    await c.db.q(`UPDATE bnb_article SET "commentCount"=GREATEST(0,"commentCount"-1) WHERE "_id"=$1`, [row.article]);
    return clean(row);
});
route('GET', '/recent-comments', ['admin'], async ({ db }) => {
    const rows = await db.q(`SELECT * FROM bnb_comment ORDER BY "createdAt" DESC LIMIT 10`);
    const arts = await db.q(`SELECT "_id",title FROM bnb_article WHERE "_id"=ANY($1)`, [
        [...new Set(rows.map((x) => x.article))],
    ]);
    const m = new Map(arts.map((a) => [a._id, a]));
    return rows.map((r) => ({ ...clean(r), article: m.get(r.article) ?? r.article }));
});
route('DELETE', '/comments', ['admin'], async ({ db, req }) => {
    const ids: string[] = req.body?.ids ?? [];
    if (!ids.length) throw bad('ids required');
    const rows = await db.q(`DELETE FROM bnb_comment WHERE "_id"=ANY($1) RETURNING article`, [ids]);
    if (!rows.length) throw notFound('没有可删除的评论');
    for (const r of rows)
        await db.q(`UPDATE bnb_article SET "commentCount"=GREATEST(0,"commentCount"-1) WHERE "_id"=$1`, [r.article]);
    return { deletedCount: rows.length };
});
route('POST', '/like-comment/:id', ['user', 'admin'], async (c) => {
    const row = (await c.db.q(`SELECT * FROM bnb_comment WHERE "_id"=$1`, [c.params[0]]))[0];
    if (!row) throw notFound();
    const likes: string[] = row.likes || [];
    const uid = c.user!.id;
    const next = likes.includes(uid) ? likes.filter((x) => x !== uid) : [...likes, uid];
    const out = await c.db.q(`UPDATE bnb_comment SET likes=$2 WHERE "_id"=$1 RETURNING *`, [
        row._id,
        JSON.stringify(next),
    ]);
    return clean(out[0]);
});

// ---- login logs -----------------------------------------------------------------------
async function logLogin(db: Db, req: ApiRequest, type: string, user: string) {
    const info = uaInfo(req.ua);
    await db.q(`INSERT INTO bnb_loginlog("_id",type,browser,os,ip,"user") VALUES($1,$2,$3,$4,$5,$6)`, [
        newId(),
        type,
        info.browser,
        info.os,
        req.ip,
        user,
    ]);
}
async function withUsers(db: Db, rows: Row[]) {
    const users = await userBrief(db, [...new Set(rows.map((r) => r.user))]);
    return rows.map((r) => ({ ...clean(r), user: users.get(r.user) ?? r.user }));
}
route('GET', '/admin-logs', ['admin'], async ({ db, req }) => {
    const page = toInt(req.query.page, 1, 1, 10000);
    const limit = toInt(req.query.limit, 100, 1, 1000);
    const total = (await db.q(`SELECT count(*)::int n FROM bnb_loginlog`))[0].n;
    const rows = await db.q(
        `SELECT * FROM bnb_loginlog ORDER BY "createdAt" DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`
    );
    return { items: await withUsers(db, rows), totalCount: total };
});
route('GET', '/recent-admin-logs', ['admin'], async ({ db }) => {
    const rows = await db.q(`SELECT * FROM bnb_loginlog ORDER BY "createdAt" DESC LIMIT 10`);
    return withUsers(db, rows);
});

// ---- files (storage is not enabled on this deployment) ----------------------------------
route('GET', '/files', ['admin'], async () => ({ items: [], totalCount: 0 }));
route('POST', '/files/upload', ['admin'], async () => {
    throw new HttpError(501, '文件上传在此部署中未启用，请使用外部图片链接');
});
route('DELETE', '/files/:id', ['admin'], async () => null);
route('DELETE', '/files', ['admin'], async () => ({ deletedCount: 0 }));

// captcha: SVG image, answer kept in a signed cookie
const CAP_CHARS = '23456789abcdefghjkmnpqrstuvwxyz';
route('GET', '/files/captcha', null, async ({ req }) => {
    let code = '';
    let glyphs = '';
    for (let i = 0; i < 4; i++) {
        const ch = CAP_CHARS[randomBytes(1)[0] % CAP_CHARS.length];
        code += ch;
        const rot = (randomBytes(1)[0] % 30) - 15;
        const y = 26 + (randomBytes(1)[0] % 8);
        const col = `rgb(${randomBytes(1)[0] % 160},${randomBytes(1)[0] % 160},${randomBytes(1)[0] % 160})`;
        glyphs += `<text x="${14 + i * 24}" y="${y}" font-size="24" font-family="Arial,Helvetica,sans-serif" font-weight="bold" fill="${col}" transform="rotate(${rot} ${14 + i * 24} ${y})">${ch}</text>`;
    }
    let lines = '';
    for (let i = 0; i < 5; i++) {
        const r = () => randomBytes(1)[0];
        lines += `<line x1="${r() % 120}" y1="${r() % 40}" x2="${r() % 120}" y2="${r() % 40}" stroke="rgb(${r() % 200},${r() % 200},${r() % 200})" stroke-width="1"/>`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40" viewBox="0 0 120 40"><rect width="120" height="40" fill="#f1f1f1"/>${lines}${glyphs}</svg>`;
    // Keep the last few codes: the login page can request the image twice (SSR + hydration).
    const prev = await readToken(req.cookies.cap);
    const codes: string[] = [...((prev?.cs as string[]) || []), code].slice(-4);
    const tok = await signToken({ cs: codes }, '10m');
    return {
        status: 200,
        text: svg,
        contentType: 'image/svg+xml',
        cookies: [cookie('cap', tok, { maxAge: 600, httpOnly: true })],
    } as ApiResponse;
});

// ---- users -------------------------------------------------------------------------------------
const userPublic = (u: Row) => ({
    type: u.type,
    username: u.username,
    avatar: u.avatar,
    id: u._id,
    disabled: u.disabled,
});

async function issueLogin(db: Db, req: ApiRequest, u: Row, type: string): Promise<ApiResponse> {
    const token = await signToken({ id: u._id, roles: [u.type], disabled: u.disabled });
    const user = userPublic(u);
    await logLogin(db, req, type, u._id);
    return {
        status: 200,
        json: { user, token },
        cookies: [
            cookie('mstoken', token, { maxAge: 604800, httpOnly: true }),
            cookie('user', JSON.stringify({ ...user, token }), { maxAge: 604800 }),
        ],
    };
}

route('POST', '/user/auth/login', null, async ({ db, req }) => {
    const b = req.body ?? {};
    const cap = await readToken(req.cookies.cap);
    if (!cap || !b.captcha || !((cap.cs as string[]) || []).includes(String(b.captcha).toLowerCase())) {
        throw bad('验证码输入有误，请重新检查后再登陆');
    }
    const pw = decryptClientPassword(String(b.password ?? ''));
    const rows = b.email
        ? await db.q(`SELECT * FROM bnb_user WHERE email=$1`, [b.email])
        : await db.q(`SELECT * FROM bnb_user WHERE account=$1`, [b.account ?? '']);
    const u = rows[0];
    if (!u || !pw || !verifyPassword(pw, u.password)) {
        throw bad(b.isAdmin ? '账号或者密码输入有误，请重新检查后再登陆' : '邮箱或者密码输入有误，请重新检查后再登陆');
    }
    if (u.disabled) throw new HttpError(401, '该账号已被管理员禁用！');
    if (b.isAdmin && u.type !== 'admin') throw new HttpError(401, '该账号未被授权登录管理系统！');
    return issueLogin(db, req, u, '账号登录');
});
route('POST', '/user/auth/email', null, async () => {
    throw bad('Registration is closed on this site');
});
route('POST', '/user/auth/signup', null, async () => {
    throw bad('Registration is closed on this site');
});
route('GET', '/user/authorize/github', null, async () => {
    throw bad('GitHub login is not enabled on this site');
});
route('GET', '/user/login-info', ['admin'], async ({ db, user }) => {
    const u = (await db.q(`SELECT * FROM bnb_user WHERE "_id"=$1`, [user!.id]))[0];
    if (!u) throw new HttpError(403, '非法请求！');
    const { password, ...rest } = u;
    return clean(rest);
});
route('PUT', '/user/update', ['admin'], async ({ db, req, user }) => {
    const b = req.body ?? {};
    const sets: string[] = [];
    const vals: unknown[] = [user!.id];
    for (const k of ['username', 'avatar', 'email', 'gender']) {
        if (b[k] !== undefined) {
            vals.push(k === 'email' && b[k] === '' ? null : b[k]);
            sets.push(`"${k}"=$${vals.length}`);
        }
    }
    if (sets.length) await db.q(`UPDATE bnb_user SET ${sets.join(',')},"updatedAt"=now() WHERE "_id"=$1`, vals);
    return { acknowledged: true };
});
route('PUT', '/user/reset-password', ['admin'], async ({ db, req, user }) => {
    const pw = String(req.body?.password ?? '');
    if (pw.length < 8) throw bad('密码至少8位');
    await db.q(`UPDATE bnb_user SET password=$2,"updatedAt"=now() WHERE "_id"=$1`, [user!.id, hashPassword(pw)]);
    return { acknowledged: true };
});
route('GET', '/user/list', ['admin'], async ({ db, req }) => {
    const page = toInt(req.query.page, 1, 1, 10000);
    const limit = toInt(req.query.limit, 10, 1, 1000);
    const total = (await db.q(`SELECT count(*)::int n FROM bnb_user`))[0].n;
    const rows = await db.q(
        `SELECT * FROM bnb_user ORDER BY "createdAt" DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`
    );
    return {
        items: rows.map((r) => {
            const { password, ...x } = r;
            return clean(x);
        }),
        totalCount: total,
    };
});
route('DELETE', '/user/delete/:id', ['admin'], async ({ db, params, user }) => {
    if (params[0] === user!.id) throw bad('不能删除自己');
    const row = (await db.q(`DELETE FROM bnb_user WHERE "_id"=$1 RETURNING "_id"`, [params[0]]))[0];
    if (!row) throw notFound();
    return row;
});
route('DELETE', '/user/batch', ['admin'], async ({ db, req, user }) => {
    const ids: string[] = (req.body?.ids ?? []).filter((i: string) => i !== user!.id);
    if (!ids.length) throw notFound('没有可删除的用户');
    const rows = await db.q(`DELETE FROM bnb_user WHERE "_id"=ANY($1) RETURNING "_id"`, [ids]);
    return { deletedCount: rows.length };
});
route('PUT', '/user/update-status', ['admin'], async ({ db, req, user }) => {
    if (req.body?.id === user!.id) throw bad('不能禁用自己');
    await db.q(`UPDATE bnb_user SET disabled=$2 WHERE "_id"=$1`, [req.body?.id, !!req.body?.disabled]);
    return { acknowledged: true };
});

// ---- rss ----------------------------------------------------------------------------------------
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
route('GET', '/rss', null, async ({ db, req }) => {
    const cfg = await getConfig(db);
    const rows = await db.q(
        `SELECT * FROM bnb_article WHERE "isDraft"=false AND "isDeleted"=false ORDER BY "createdAt" DESC LIMIT 50`
    );
    const host = req.query.__host || cfg.siteDomain || '';
    const items = rows
        .map(
            (a) =>
                `<item><title>${esc(a.title)}</title><link>${esc(host)}/blog/articles/${a._id}</link><guid>${esc(host)}/blog/articles/${a._id}</guid><pubDate>${new Date(a.createdAt).toUTCString()}</pubDate><description>${esc(cleanArticleHtml(a.content))}</description></item>`
        )
        .join('');
    return {
        status: 200,
        text: `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${esc(cfg.siteTitle)}</title><description>${esc(cfg.siteMetaDescription)}</description><link>${esc(host)}</link>${items}</channel></rss>`,
        contentType: 'application/xml; charset=utf-8',
    } as ApiResponse;
});

// ---- entry ------------------------------------------------------------------------------------------
let ready: Promise<void> | null = null;

async function ensureAdmin(db: Db) {
    // First run only: create the admin account from ADMIN_ACCOUNT / ADMIN_PASSWORD (Worker secrets).
    const n = (await db.q(`SELECT count(*)::int n FROM bnb_user WHERE type='admin'`))[0].n;
    if (n > 0) return;
    const account = process.env.ADMIN_ACCOUNT;
    const pw = process.env.ADMIN_PASSWORD;
    if (!account || !pw) return;
    await db.q(
        `INSERT INTO bnb_user("_id",type,username,account,avatar,password) VALUES($1,'admin',$2,$2,'/static/avatar.png',$3) ON CONFLICT DO NOTHING`,
        [newId(), account, hashPassword(pw)]
    );
}

export async function handleApi(req: ApiRequest): Promise<ApiResponse> {
    let db: Db | null = null;
    try {
        const path = req.path.replace(/\/+$/, '') || '/';
        let match: [(typeof routes)[number], RegExpExecArray] | null = null;
        let pathMatched = false;
        for (const r of routes) {
            const m = r[1].exec(path);
            if (m) {
                pathMatched = true;
                if (r[0] === req.method) {
                    match = [r, m];
                    break;
                }
            }
        }
        if (!match)
            return {
                status: pathMatched ? 405 : 404,
                json: { statusCode: pathMatched ? 405 : 404, message: 'Not Found' },
            };
        db = await openDb();
        if (!ready) ready = ensureSchema(db).then(() => ensureAdmin(db!));
        await ready.catch((e) => {
            ready = null;
            throw e;
        });
        const [[, , roles, fn], m] = match;
        const tok = await readToken(req.cookies.mstoken);
        let user: Ctx['user'] = tok?.id ? { id: tok.id, roles: tok.roles || [] } : null;
        if (user) {
            const u = (await db.q(`SELECT type,disabled FROM bnb_user WHERE "_id"=$1`, [user.id]))[0];
            if (!u || u.disabled) user = null;
            else user.roles = [u.type];
        }
        const ctx: Ctx = { req, db, user, params: m.slice(1).map(decodeURIComponent) };
        if (roles && !roles.includes('all')) requireRole(ctx, ...roles);
        const out = await fn(ctx);
        if (out && typeof out === 'object' && 'status' in out && ('json' in out || 'text' in out))
            return out as ApiResponse;
        return { status: 200, json: out ?? null };
    } catch (e: any) {
        if (e instanceof HttpError) return { status: e.status, json: { statusCode: e.status, message: e.message } };
        console.error('api error', e?.message);
        return { status: 500, json: { statusCode: 500, message: 'Internal server error' } };
    } finally {
        await db?.close();
    }
}

export { createHash };
