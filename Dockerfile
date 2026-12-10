FROM node:24-bookworm-slim

ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /app

COPY package.json server.mjs ./
COPY public/ ./public/

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/healthz').then((r) => { if (!r.ok) process.exitCode = 1; }).catch(() => { process.exitCode = 1; });"]
CMD ["node", "server.mjs"]
