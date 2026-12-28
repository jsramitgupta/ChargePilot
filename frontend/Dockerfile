FROM node:24.22.1-bookworm-slim@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205 AS frontend-build

WORKDIR /build

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
RUN npm run build

FROM python:3.15-slim@sha256:2da676046630d7bf14c6764ae1143dc7fa0377a53f94bf5a642f0b214aca5bce AS runtime

WORKDIR /app

RUN apt-get update \
    && apt-get upgrade --yes \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 chargepilot \
    && useradd --system --uid 10001 --gid chargepilot --create-home --home-dir /home/chargepilot chargepilot \
    && python -m pip uninstall --yes pip setuptools msgpack urllib3 \
    && rm -rf /usr/local/lib/python3.15/ensurepip

COPY app/frontend_server.py ./app/frontend_server.py
COPY --from=frontend-build /build/dist ./frontend-dist

FROM scratch AS final

COPY --from=runtime / /

WORKDIR /app

ENV PATH="/usr/local/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin"

USER 10001:10001

EXPOSE 5173

CMD ["python", "app/frontend_server.py"]
