FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g @anthropic-ai/claude-code@2.1.358
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY prompts ./prompts
RUN mkdir data && chown node:node data
USER node
EXPOSE 3000
CMD ["node", "src/index.ts"]
