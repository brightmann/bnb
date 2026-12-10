import axios from 'axios';
import Cookies from 'js-cookie';

let baseUrl = '';
if (typeof window !== 'undefined') {
    baseUrl = '';
} else {
    baseUrl = 'http://127.0.0.1:8080';
}

const instance = axios.create({
    baseURL: baseUrl,
});

instance.defaults.timeout = 5000;

// Server-side rendering on Cloudflare: call the API in-process instead of over HTTP.
if (typeof window === 'undefined') {
    instance.defaults.adapter = async (config: any) => {
        const { handleApi } = await import('@blog/cf/api');
        const { LOGO_SVG } = await import('@blog/cf/logo');
        const full = new URL(config.url || '/', 'http://internal');
        const reply = (status: number, data: any) => {
            const res = { data, status, statusText: String(status), headers: {}, config, request: {} };
            if (status >= 200 && status < 300) return res;
            const err: any = new Error('Request failed with status code ' + status);
            err.response = res;
            err.config = config;
            err.isAxiosError = true;
            throw err;
        };
        if (!full.pathname.startsWith('/api/')) {
            return full.pathname === '/static/logo.svg' ? reply(200, LOGO_SVG) : reply(404, null);
        }
        const query: Record<string, string> = {};
        full.searchParams.forEach((v, k) => (query[k] = v));
        Object.entries(config.params || {}).forEach(([k, v]) => {
            if (v !== undefined && v !== null && v !== '') query[k] = String(v);
        });
        const r = await handleApi({
            method: String(config.method || 'get').toUpperCase(),
            path: full.pathname.replace(/^\/api/, ''),
            query,
            body: typeof config.data === 'string' ? JSON.parse(config.data) : config.data,
            cookies: {},
            ip: '',
            ua: '',
        });
        return reply(r.status, r.text !== undefined ? r.text : r.json);
    };
}

instance.interceptors.request.use(
    function (c: any) {
        const userS = Cookies.get('user');
        if (userS) {
            const user = JSON.parse(userS);
            c.headers.authorization = user?.token || '';
        }
        return c;
    },
    function (error) {
        return Promise.reject(error);
    }
);

/**
 * 配置request请求时的默认参数
 */

export default instance;
