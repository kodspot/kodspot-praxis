# PostgreSQL 18 with pgBackRest (ADR-0009, RUNBOOK section 7): continuous WAL archiving and nightly
# backups to the environment's S3 backup bucket, encrypted. Built on the VM by infra/deploy.sh.
FROM postgres:18.7-bookworm
RUN apt-get update \
  && apt-get install -y --no-install-recommends pgbackrest=2.60.1-1.pgdg12+1 ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && install -d -o postgres -g postgres -m 750 /var/log/pgbackrest /var/spool/pgbackrest /tmp/pgbackrest
# The server, pgBackRest and every command run as postgres, never root.
USER postgres
