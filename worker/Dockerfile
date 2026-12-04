# Debian, not Alpine: the import's browser (headless Chromium, lib/import/browser) needs glibc.
FROM node:22-bookworm-slim

WORKDIR /home/node/app

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

RUN npm install -g pnpm@10 && chown node:node /home/node/app

COPY --chown=node:node package.json pnpm-lock.yaml ./

# Chromium's headless shell and the system libraries it needs — the version playwright-core in
# package.json drives. Before the app's own install, so a code change doesn't download it again.
# Only the service consuming the `heavy` queue reads pages in a browser (lib/import/browser): the
# others set WORKER_BROWSER=off (Railway passes a service's variables in as build arguments) and
# stay a few hundred MB smaller and quicker to deploy.
ARG WORKER_BROWSER=on
RUN if [ "$WORKER_BROWSER" != "off" ]; then \
      npx -y "playwright-core@$(node -p "require('./package.json').dependencies['playwright-core']")" \
        install --with-deps --only-shell chromium \
      && rm -rf /var/lib/apt/lists/* /root/.npm; \
    fi

# Not root: a hole in a processor (an import parsing someone's web page) gets the app's files at most.
USER node

# Dev dependencies included — the worker runs from source through tsx. NODE_ENV is set only below,
# or pnpm would leave them out.
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY --chown=node:node . .

ENV NODE_ENV=production \
    LOG_SERVICE=worker \
    PAYLOAD_MIGRATING=true

# node itself as PID 1, not pnpm → sh → tsx: SIGTERM on a deploy reaches the worker's own handler
# (runtime/shutdown), which lets running jobs finish instead of having them killed mid-send.
CMD ["node", "--import", "tsx", "worker/src/run.ts"]
