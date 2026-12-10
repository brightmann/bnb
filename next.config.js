/* eslint-disable */
const path = require('path');
const { dependencies } = require('./package.json');

// Bundle ESM-only dependencies used by Nest's CommonJS entry point.
const bundled = ['antd', 'rxjs', 'arctic', 'nanoid', 'sanitize-html'];

const resolve = (dir) => path.resolve(__dirname, dir);

module.exports = {
    serverExternalPackages: Object.keys(dependencies).filter((name) => !bundled.includes(name)),
    experimental: { cpus: 1, webpackBuildWorker: true, esmExternals: 'loose' },
    outputFileTracingIncludes: { '/api/**': ['./node_modules/@napi-rs/canvas-linux-x64-gnu/**/*', './node_modules/@canvas-fonts/helveticaneue/**/*'] },
    async redirects() { return [{ source: '/', destination: '/blog', permanent: false }]; },
    async rewrites() { return [
        { source: '/blog/rss', destination: '/api/feed' },
        { source: '/blog/articles/:id', destination: '/blog/article?id=:id' },
        { source: '/m/blog/articles/:id', destination: '/m/blog/article?id=:id' },
        { source: '/blog/page/:page(\\d+)', destination: '/blog?page=:page' },
        { source: '/m/blog/page/:page(\\d+)', destination: '/m/blog?page=:page' },
        { source: '/static/images/:path*', destination: '/assets/images/:path*' },
    ]; },
    transpilePackages: ['antd-mobile', 'arctic', 'nanoid', 'sanitize-html', 'htmlparser2'],
    webpack: (config, { buildId, dev, isServer, defaultLoaders, webpack }) => {
        // Nest and Mongoose inspect class names and constructor source at runtime.
        if (isServer) config.optimization.minimize = false;
        config.module.rules.push({
            test: /\.(txt|svg|ttf)$/,
            type: 'asset',
            generator: {
                filename: 'static/[hash][ext][query]',
            },
            parser: {
                dataUrlCondition: {
                    maxSize: 100 * 1024,
                },
            },
        });
        config.resolve.alias = {
            ...config.resolve.alias,
            '@blog': resolve('./'),
        };
        return config;
    },
};
