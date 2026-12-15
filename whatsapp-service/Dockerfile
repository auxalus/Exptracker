FROM node:26-slim

WORKDIR /app
ENV NODE_ENV=production
ENV WHATSAPP_SERVICE_HOST=0.0.0.0
ENV WHATSAPP_SERVICE_PORT=3001
ENV EXPTRACKER_DB_PATH=/app/.data/exptracker.db

COPY whatsapp-service/package.json ./package.json
RUN npm install --omit=dev && npm cache clean --force

RUN mkdir -p /app/.data && chown -R node:node /app

COPY --chown=node:node src/lib ./src/lib
COPY --chown=node:node whatsapp-service ./whatsapp-service

USER node

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/health').then((r)=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["node", "whatsapp-service/src/server.ts"]
