FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
# Kein EXPOSE: der Listen-Port kommt zur Laufzeit aus APP_PORT (Default 3000) —
# die App ist ohnehin nur ueber Traefik (Label server.port=${APP_PORT}) erreichbar.
CMD ["node", "index.js"]
