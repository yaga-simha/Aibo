# syntax=docker/dockerfile:1
# Aibo (Partner #1) — Ultra-Compact Zero-Dependency OCI Image
# Pure Python 3.13 stdlib + SQLite WAL + zero-build browser UI (~35 MB uncompressed / ~13 MB compressed).
# Open/zero-friction personal-host defaults; cloud-grade auth & security will live behind a future feature flag.

FROM python:3.13-alpine

LABEL org.opencontainers.image.title="Aibo (Partner #1)" \
      org.opencontainers.image.description="Local-first Entrepreneur Brain-to-Business OS (zero-dependency Python stdlib + SQLite WAL)" \
      org.opencontainers.image.version="1.1.0"

# Strip unused packaging/GUI/test/C-dev bloat (~26-30 MB saved) and create non-root runtime user + /data volume dir.
RUN rm -rf \
      /usr/local/lib/python3.13/ensurepip \
      /usr/local/lib/python3.13/idlelib \
      /usr/local/lib/python3.13/tkinter \
      /usr/local/lib/python3.13/turtledemo \
      /usr/local/lib/python3.13/turtle.py \
      /usr/local/lib/python3.13/pydoc_data \
      /usr/local/lib/python3.13/test \
      /usr/local/lib/python3.13/config-3.13-* \
      /usr/local/lib/python3.13/site-packages/pip* \
      /usr/local/lib/python3.13/site-packages/wheel* \
      /usr/local/lib/libpython3.13.a \
      /usr/local/include \
      /usr/local/share/man \
      /usr/local/bin/pip* \
      /usr/local/bin/idle* \
      /usr/local/bin/pydoc* \
    && find /usr/local/lib/python3.13 -type d -name '__pycache__' -exec rm -rf {} + \
    && addgroup -g 10001 -S aibo \
    && adduser -u 10001 -S -G aibo -H -s /sbin/nologin aibo \
    && mkdir -p /app /data/research_bridge \
    && chown -R 10001:10001 /app /data

WORKDIR /app
COPY --chown=10001:10001 . /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    AIBO_HOST=0.0.0.0 \
    AIBO_PORT=8790 \
    AIBO_DATA_DIR=/data \
    AIBO_BRIDGE_DIR=/data/research_bridge

USER 10001:10001
VOLUME ["/data"]
EXPOSE 8790

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["python3", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8790/api/ready', timeout=2)"]

STOPSIGNAL SIGTERM
ENTRYPOINT ["python3", "/app/server.py"]
