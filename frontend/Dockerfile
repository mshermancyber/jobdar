# Stage 1 — Build Angular app
FROM node:22-alpine AS builder

WORKDIR /app

# Install Angular CLI globally
RUN npm install -g @angular/cli@19

# Copy package files and install dependencies
COPY package.json package-lock.json* ./
RUN npm ci

# Copy source and build
COPY . .
RUN ng build --configuration production

# Stage 2 — Serve with Nginx
FROM nginx:alpine

# Remove default Nginx config
RUN rm /etc/nginx/conf.d/default.conf

# Copy our custom config
COPY nginx/nginx.conf /etc/nginx/conf.d/default.conf

# Copy built Angular files
COPY --from=builder /app/dist/frontend/browser /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
