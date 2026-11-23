# 前端镜像构建（上下文 = frontend/，由 docker-compose 指定）
# syntax=docker/dockerfile:1
FROM node:24-alpine AS build
WORKDIR /app

# 先只拷依赖清单，改代码时能复用依赖层缓存
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --registry=https://registry.npmmirror.com

COPY . .
RUN npm run build

# 运行镜像只用 Nginx 托管静态文件；反向代理配置由 compose 挂载 deploy/nginx.conf
FROM nginx:1.27-alpine
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
