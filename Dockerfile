FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev

COPY server.js ./

ENV NODE_ENV=production
# Koyeb injects PORT at runtime; 8080 is just the documented default for
# local/manual runs.
EXPOSE 8080

CMD ["node", "server.js"]
