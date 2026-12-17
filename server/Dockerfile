# --- deps: full deps (incl. dev) for compiling TypeScript. No browser
# download here -- only the prod-deps stage below actually runs Playwright
# at runtime. better-sqlite3 (drizzle-orm's optional peer dep, only ever
# imported from *.spec.ts, which tsconfig.build.json excludes -- dist/
# never touches it) has no prebuilt binary for this platform, and npm's
# --omit=dev/--omit=optional flags don't reliably skip it here since it's
# simultaneously a direct devDependency AND an optional peer -- installing
# a real C++ toolchain so it actually compiles is the reliable path,
# confirmed against fighting npm's omit resolution instead.
FROM node:24-slim AS deps
WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci

# --- build: compile TypeScript (nest build -> dist/) ---
FROM deps AS build
COPY . .
RUN npm run build

# --- prod-deps: production-only deps, on the official Playwright image so
# the postinstall browser check resolves against the browsers already
# baked into this image at the exact pinned playwright version (see
# package-lock.json) -- no separate `playwright install` step needed.
# Same better-sqlite3 caveat as the deps stage above (python3 is already
# present in this image; make/g++ still aren't).
FROM mcr.microsoft.com/playwright:v1.62.0-noble AS prod-deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# --- runtime ---
FROM mcr.microsoft.com/playwright:v1.62.0-noble AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./

EXPOSE 3000
# Not dist/main.js -- tsconfig.json has no explicit rootDir, so tsc infers
# it from the widest common path across all compiled inputs (nest-cli.json
# only sets sourceRoot for the CLI's own scaffolding, not tsc's rootDir),
# landing main.ts's output at dist/src/main.js. package.json's own
# start:prod script ("node dist/main") is stale against this real output
# path -- confirmed live, not relied on here.
CMD ["node", "dist/src/main"]
