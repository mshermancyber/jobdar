FROM mcr.microsoft.com/playwright:v1.61.1-noble

RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy package files and install all deps (tsx needed at runtime)
COPY package.json package-lock.json* ./
RUN npm install

# Copy source code
COPY src/ ./src/
COPY tsconfig.json ./

# Expose backend port
EXPOSE 3000

# Run with tsx (installed as a regular dep so it's available)
CMD ["npx", "tsx", "src/server.ts"]
