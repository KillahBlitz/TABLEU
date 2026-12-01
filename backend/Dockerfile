FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=5001
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --chown=node:node src/ ./src/
RUN mkdir -p /app/uploads && chown node:node /app/uploads
USER node
EXPOSE 5001
CMD ["node", "src/server.js"]
