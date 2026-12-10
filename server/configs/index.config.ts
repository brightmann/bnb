export const environment = process.env.NODE_ENV;
export const isDevMode = Object.is(environment, 'development');
export const isProdMode = Object.is(environment, 'production');
export const isTestMode = Object.is(environment, 'test');

export const isVercel = process.env.VERCEL === '1' || process.env.BNB_VERCEL === '1';
const atlasUrl = () => {
    const { MONGODB_HOST, MONGODB_USER, MONGODB_DB_PASSWORD } = process.env;
    if (!MONGODB_HOST || !MONGODB_USER || !MONGODB_DB_PASSWORD || !/^[a-z0-9.-]+\.mongodb\.net$/i.test(MONGODB_HOST)) {
        throw new Error('Missing or invalid bnb Atlas connection settings');
    }
    return `mongodb+srv://${encodeURIComponent(MONGODB_USER)}:${encodeURIComponent(MONGODB_DB_PASSWORD)}@${MONGODB_HOST}/bnb?retryWrites=true&w=majority&authSource=admin`;
};

export const APP_SERVER = {
    hostname: 'localhost',
    port: '8080',
    environment,
};

export const MONGODB = {
    uri: isVercel ? atlasUrl() : isDevMode
        ? 'mongodb://localhost:27017/dev'
        : isTestMode
          ? 'mongodb://localhost:27017/test'
          : process.env.MONGODB_URL ||
            `mongodb://${process.env.MONGODB_HOSTNAME || 'localhost'}:${process.env.MONGODB_PORT || '27017'}/blog`,
    username: process.env.MONGODB_USERNAME || '',
    password: process.env.MONGODB_PASSWORD || '',
};

const secret = (key: string, localDefault: string) => {
    const value = process.env[key];
    if (isVercel && (!value || value.length < 32)) throw new Error(`Missing production secret: ${key}`);
    return value || localDefault;
};
export const JWT_TOKEN_SECRET_KEY = secret('JWT_TOKEN_SECRET_KEY', 'jwt-token');
export const SESSION_SECRET_KEY = secret('SESSION_SECRET_KEY', 'my-secret');

/**
 * 间隔时间 1 个小时 (60 * 60 * 1000毫秒)
 * 每个 ip 最多 30 条
 */
export const API_COMMENT_POST_RATE_LIMIT = {
    windowMs: 60 * 60 * 1000,
    max: 30,
};

/**
 * 间隔时间 1 个小时 (60 * 60 * 1000毫秒)
 * 每个 ip 最多 5000 次请求
 */
export const API_REQUEST_RATE_LIMIT = {
    windowMs: 60 * 60 * 1000,
    max: 5000,
};
