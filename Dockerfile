FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY public/ public/
COPY src/ src/
USER node
ENV NODE_ENV=production HOST=0.0.0.0 ONE_PROXY=1
CMD ["node","src/main.mjs"]
