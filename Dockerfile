# Dockerfile for Vexnar - Testing & CI/CD
# Multi-stage build for smaller production image
# Usage: docker build -t cosmetic-store:test -f Dockerfile .

# ============================================================
# Stage 1: Base / Dependencies
# ============================================================
FROM node:20-alpine AS base

# Install system dependencies for native modules (bcryptjs, mysql2, etc.)
RUN apk add --no-cache \
    python3 \
    make \
    g++ \
    mysql-client \
    && rm -rf /var/cache/apk/*

WORKDIR /app

# Copy package files
COPY package*.json ./

# ============================================================
# Stage 2: Development / Test Dependencies
# ============================================================
FROM base AS dev-deps

# Install ALL dependencies (including devDependencies)
RUN npm ci --include=dev

# Copy source code
COPY . .

# ============================================================
# Stage 3: Production Dependencies Only
# ============================================================
FROM base AS prod-deps

# Install only production dependencies
RUN npm ci --omit=dev --ignore-scripts

# ============================================================
# Stage 4: Build
# ============================================================
FROM dev-deps AS builder

# Build the application (TypeScript -> JS, Vite build)
RUN npm run build

# ============================================================
# Stage 5: Test Runner
# ============================================================
FROM dev-deps AS tester

# Run tests
# Can be overridden: docker run cosmetic-store:test npm run test:e2e
CMD ["npm", "test"]

# ============================================================
# Stage 6: Production Runtime (Node.js only, no Electron)
# ============================================================
FROM node:20-alpine AS runtime

# Install runtime dependencies
RUN apk add --no-cache \
    mysql-client \
    tzdata \
    && rm -rf /var/cache/apk/*

WORKDIR /app

# Create non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S cosmetic -u 1001 -G nodejs

# Copy production dependencies
COPY --from=prod-deps --chown=cosmetic:nodejs /app/node_modules ./node_modules

# Copy built application
COPY --from=builder --chown=cosmetic:nodejs /app/out ./out
COPY --from=builder --chown=cosmetic:nodejs /app/package.json ./
COPY --from=builder --chown=cosmetic:nodejs /app/src/server ./src/server
COPY --from=builder --chown=cosmetic:nodejs /app/src/common ./src/common

# Copy resources (icon, license, scripts)
COPY --from=builder --chown=cosmetic:nodejs /app/resources ./resources
COPY --from=builder --chown=cosmetic:nodejs /app/scripts ./scripts

# Create necessary directories
RUN mkdir -p logs && chown -R cosmetic:nodejs logs

# Switch to non-root user
USER cosmetic

# Environment variables
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    TZ=Asia/Riyadh

# Expose ports
EXPOSE 3000 3306

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
    CMD node -e "require('http').get('http://localhost:3000/health', (r) => {if(r.statusCode!==200) process.exit(1)})" || exit 1

# Entry point - runs Express server only (no Electron in Docker)
# For Electron, use the packaged .exe on Windows
ENTRYPOINT ["node", "out/main/index.js"]

# Default command (can be overridden)
CMD ["startServer"]