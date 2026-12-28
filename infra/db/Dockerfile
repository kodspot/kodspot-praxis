# PostgreSQL 18 with pgBackRest (ADR-0009, RUNBOOK section 7): continuous WAL archiving and nightly
# backups to the environment's S3 backup bucket, encrypted. Built on the VM by infra/deploy.sh.
# Google's copy of Docker Hub (as the app's Dockerfile), pinned by digest: a re-pushed tag cannot
# change the database's image, and CI builds and scans this same image (audit A102).
FROM mirror.gcr.io/library/postgres:18.7-bookworm@sha256:d010eedf02d9fddccef1645e12d6ea4154b2b412606e130bc2149740613fcbc0
# gosu is only for starting as root, which this image never does (USER postgres below); its old Go
# carries known flaws, so it is not kept.
RUN rm /usr/local/bin/gosu \
  && apt-get update \
  && apt-get install -y --no-install-recommends pgbackrest=2.60.1-1.pgdg12+1 ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && install -d -o postgres -g postgres -m 750 /var/log/pgbackrest /var/spool/pgbackrest /tmp/pgbackrest
# The server, pgBackRest and every command run as postgres, never root.
USER postgres
