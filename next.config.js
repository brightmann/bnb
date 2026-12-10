/* eslint-disable */
const path = require('path');

const resolve = (dir) => path.resolve(__dirname, dir);

module.exports = {
    transpilePackages: ['antd-mobile'],
    typescript: { ignoreBuildErrors: true },
    async rewrites() {
        return [
            { source: '/blog/page/:page(\\d+)', destination: '/blog?page=:page' },
            { source: '/blog/articles/:id', destination: '/blog/article?id=:id' },
            { source: '/m/blog/articles/:id', destination: '/m/blog/article?id=:id' },
            { source: '/blog/rss', destination: '/api/rss' },
            { source: '/m/blog/rss', destination: '/api/rss' },
        ];
    },
    webpack: (config, { buildId, dev, isServer, defaultLoaders, webpack }) => {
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
