# API image (the web client is deployed separately, e.g. on Vercel).
FROM node:25-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
COPY client/package.json client/package.json
COPY server/package.json server/package.json
RUN npm ci --omit=dev --workspace server && npm cache clean --force
COPY server ./server
RUN mkdir -p /app/server/private-uploads && chown -R node:node /app
USER node
EXPOSE 4000
CMD ["npm", "--workspace", "server", "start"]
