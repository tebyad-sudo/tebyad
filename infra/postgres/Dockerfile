# Postgres 16 + pgvector + WAL-G (architecture rows 10 and 21).
# WAL-G ships continuous WAL archives and daily base backups to S3-compatible storage
# in another datacenter. With WALG_S3_PREFIX empty, archiving is a no-op (local dev).
FROM pgvector/pgvector:pg16

ARG WALG_VERSION=v3.0.7
ARG WALG_SHA256=76d51ed915165d45314bc947300b9d1776adb2d875d857f580a730fd6f66900e

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl; \
    curl -fsSL -o /tmp/walg.tgz "https://github.com/wal-g/wal-g/releases/download/${WALG_VERSION}/wal-g-pg-ubuntu-22.04-amd64.tar.gz"; \
    echo "${WALG_SHA256}  /tmp/walg.tgz" | sha256sum -c -; \
    tar -xzf /tmp/walg.tgz -C /tmp; \
    install -m 0755 /tmp/wal-g-pg-ubuntu-22.04-amd64 /usr/local/bin/wal-g; \
    rm -rf /tmp/walg.tgz /tmp/wal-g-pg-ubuntu-22.04-amd64 /var/lib/apt/lists/*; \
    wal-g --version

COPY infra/postgres/archive-wal.sh infra/postgres/backup-loop.sh infra/postgres/restore-check.sh /usr/local/bin/
RUN chmod 0755 /usr/local/bin/archive-wal.sh /usr/local/bin/backup-loop.sh /usr/local/bin/restore-check.sh
