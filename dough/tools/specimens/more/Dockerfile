# syntax=registry.example.com/dockerfile:1.7-labs
# check=skip=JSONArgsRecommended,LegacyKeyValueFormat;error=false

# Builds the booking service: assets, a native helper and a small final image.
ARG NODE_VERSION=20.11
ARG BASE="registry.example.com:5000/base/alpine"
ARG TARGETARCH

######################
# Dependencies
######################
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /src
ENV CI=true \
    NPM_CONFIG_LOGLEVEL=warn \
    # a comment may interrupt an instruction
    PATH="/src/node_modules/.bin:${PATH}"
COPY --link package.json lock.yaml* ./
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    --mount=type=secret,id=npmrc,target=/root/.npmrc,required=false \
    npm ci --no-audit --no-fund

FROM deps as assets
ARG VERSION
ARG STAGE=dev
COPY . .
RUN set -eux; \
	echo "building ${VERSION:-unknown} for ${STAGE}"; \
	if [ "$STAGE" = "prod" ]; then \
		npm run build -- --minify; \
	else \
		npm run build; \
	fi; \
	find dist -name '*.map' -delete

from golang:1.22@sha256:8cb164bbe245d930de01ec1249ffa398a837d6e130f74c407dafe01ffe79f20c AS helper
arg TARGETOS TARGETARCH
workdir /go/src/helper
copy main.go ./
run --network=none CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=${TARGETARCH} \
      go build -trimpath -ldflags "-s -w -X 'main.stage=release'" -o /out/helper main.go

FROM python:3.12-slim AS tides
ENV PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=off
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      build-essential \
      libpq-dev=15.* \

 && rm -rf /var/lib/apt/lists/*
COPY --parents --exclude=*.md tool.py project.toml /srv/
RUN --mount=type=bind,source=project.toml,target=/tmp/project.toml,ro \
    --mount=type=ssh \
    pip install --prefix="/install" "tidemark[fast]>=4.2,<5" \
 && python -c 'import sys; print("python %d.%d" % sys.version_info[:2])' \
 && sed -i -e "s|@VERSION@|$(date +%Y)|g" /srv/tool.py

FROM scratch AS export
COPY --from=helper /out/ /
COPY --from=2 /out/helper /helper-by-index

######################
# Final image
######################
FROM ${BASE}:3.20 AS final
MAINTAINER The maintainers <team@example.com>
LABEL org.example.image.title="booking" \
      org.example.image.description="Sells seats on \"ferries\"" \
      org.example.image.source=https://example.com/booking \
      "com.example.port list"='Nordhavn, Île Basse'
LABEL version 4.2.0

ENV LANG C.UTF-8
ENV APP_HOME=/opt/booking GREETING=Welcome\ aboard EMPTY=""
ARG UID=10001

SHELL ["/bin/sh", "-o", "pipefail", "-c"]
RUN apk add --no-cache \
        ca-certificates \
        nodejs~=20 \
        tini \
        tzdata \
    && apk add --no-cache --virtual .build-deps curl \
    && addgroup -S -g "${UID}" app \
    && adduser -S -D -H -u "$UID" -G app app \
    && mkdir -p $APP_HOME/data /var/log/booking \
    && chown -R app:app ${APP_HOME} \
    && apk del .build-deps \
    && rm -rf /var/cache/apk/* /tmp/*

RUN <<EOF
set -e
ln -sf /dev/stdout /var/log/booking/access.log
for port in nh ib ak; do
  mkdir -p "$APP_HOME/data/$port"
done
EOF

RUN <<-'PY' python3 || true
	print("no ${expansion} in here")
	PY

COPY <<CONF <<"MOTD" /etc/booking/
listen = 8080
home = ${APP_HOME}
CONF
Mind the gap between ship and quay.
MOTD

WORKDIR ${APP_HOME}
COPY --from=assets --chown=app:app --chmod=0644 /src/dist/ ./public/
COPY --from=helper ["/out/helper", "/usr/local/bin/helper"]
COPY --from=registry.example.com/tools/probe:v1 /probe /bin/
COPY ["app.js", "library.js", "./"]
ADD --checksum=sha256:aafa1ff97a08e2fe0b3fd91dce5ac799303644fbc89b04712c9f9b8ca78af5a3 https://files.example.com/tides-2025.tar.gz /tmp/
ADD --keep-git-dir=false https://git.example.com/fares.git#v2:data ./fares
ADD vendor/fonts.tar.xz /usr/share/fonts/
RUN ["/bin/sh", "-c", "helper --version && echo \"ok\""]

VOLUME ["/opt/booking/data", "/var/log/booking"]
VOLUME /cache
EXPOSE 8080 8443/tcp 5000-5002/udp
EXPOSE ${METRICS_PORT:-9090}
USER app:app
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=3s --start-period=1m30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

ONBUILD ARG FLAVOUR=plain
ONBUILD COPY --chown=app extras/ ./extras/
ONBUILD RUN echo "flavour: ${FLAVOUR:+set}"

ENTRYPOINT ["/sbin/tini", "--", \
            "node", "app.js"]
CMD [ "list", "--after", "7:00" ]

FROM final AS debug
USER root
HEALTHCHECK NONE
ENTRYPOINT []
CMD node --inspect=0.0.0.0:9229 app.js 2>&1 | tee /dev/stderr
