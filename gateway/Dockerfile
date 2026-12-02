FROM node:24-bookworm-slim
WORKDIR /app
COPY --chown=node:node *.mjs *.js *.html *.css *.ps1 ./
RUN mkdir /data && chown node:node /data
USER node
ENV GATEWAY_BIND=0.0.0.0 GATEWAY_PORT=4400 GATEWAY_DATABASE=/data/gateway.sqlite
EXPOSE 4400
CMD ["node", "server.mjs"]
