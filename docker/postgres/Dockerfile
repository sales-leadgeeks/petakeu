# PostgreSQL 18 with PostGIS 3.6 from Ubuntu, which publishes the fixes of both:
# building the image again brings them in. The images of the PostGIS project stay
# on the version they were first built with.
FROM postgres:18-trixie@sha256:5bf055c7e002b432aea71501b03b09c53097f68e4456a87529efb48637fae579 AS official

FROM ubuntu:26.04@sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd
# The number that the official images use, so that their volumes fit.
RUN groupadd --system --gid 999 postgres \
  && useradd --system --uid 999 --gid postgres --home-dir /var/lib/postgresql --shell /bin/bash postgres
# Pebble comes with the image of Ubuntu and starts nothing here. What is not there needs no fixes.
RUN rm -f /usr/bin/pebble && apt-get update && apt-get --yes upgrade \
  && apt-get install --yes --no-install-recommends locales postgresql-common tzdata \
  && sed -i 's/^#\?create_main_cluster.*/create_main_cluster = false/' /etc/postgresql-common/createcluster.conf \
  && apt-get install --yes --no-install-recommends postgresql-18 postgresql-18-postgis-3 \
  && localedef -i en_US -c -f UTF-8 en_US.UTF-8 \
  && rm -rf /var/lib/apt/lists/* /etc/ssl/private/ssl-cert-snakeoil.key /etc/ssl/certs/ssl-cert-snakeoil.pem \
  && install --directory --owner=postgres --group=postgres --mode=1777 /var/lib/postgresql /var/run/postgresql \
  && mkdir -p /docker-entrypoint-initdb.d
COPY --chmod=755 docker/postgres/start.sh /usr/local/bin/petakeu-postgres
COPY --from=official /usr/local/bin/docker-entrypoint.sh /usr/local/bin/docker-ensure-initdb.sh /usr/local/bin/
ENV PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/lib/postgresql/18/bin LANG=en_US.utf8 PG_MAJOR=18 PGDATA=/var/lib/postgresql/18/docker
USER postgres
STOPSIGNAL SIGINT
EXPOSE 5432
ENTRYPOINT ["petakeu-postgres"]
CMD ["postgres", "-c", "listen_addresses=*"]
