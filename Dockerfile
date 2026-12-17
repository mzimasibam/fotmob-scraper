
FROM node:22-bookworm

WORKDIR /usr/src/app

ENV NODE_ENV=production

# Install Node dependencies without running postinstall
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts

# Install Chromium and all required Linux dependencies
RUN npx playwright install --with-deps chromium

# Copy application
COPY . .

EXPOSE 8080

CMD ["npm", "start"]
