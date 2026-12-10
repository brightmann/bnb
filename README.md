# bnb on Cloudflare

This branch runs the bnb blog on Cloudflare Workers. It uses Next.js and OpenNext, with a PostgreSQL API in `cf/` instead of the original NestJS/Mongoose API. The original `master` branch still uses MongoDB. This branch does not switch between the two databases or import MongoDB data.

## Deploy

Use Node.js 22 and `npm ci --legacy-peer-deps --ignore-scripts`. Run `npm run cf:build` to build for Workers. The `Deploy to Cloudflare` workflow runs on pushes to `cloudflare` and can also be started manually. It uses the GitHub repository secret `CLOUDFLARE_API_TOKEN`.

Set the Worker's `DATABASE_URL` to a PostgreSQL connection string and `JWT_TOKEN_SECRET_KEY` to a strong random value. Set `ADMIN_ACCOUNT` and `ADMIN_PASSWORD` to initialize the first administrator. The API creates its `bnb_` tables on startup. The initialization password does not overwrite an existing account. Do not commit secrets.

## Use the blog

Open `/blog` for the published posts, `/blog/rss` for the feed, or `/admin/login` for the admin editor. The editor supports Chinese text and an HTML mode for video iframes. YouTube, Youku and Videa embed URLs are allowed; scripts and event handlers are removed from public posts. Cover images are optional and can use an HTTPS image link. File uploads, account registration, email notifications and GitHub sign-in are not enabled in this deployment.

Original project: [Node Blog](https://github.com/bs32g1038/node-blog). See [LICENSE](LICENSE).
