# Database client, restic and one script. For `backup` and `restore` in docker-compose.prod.yml.
FROM golang:1.27-trixie@sha256:9e90ede802d84ae4c908cea5ebd9751386bd5c925d94e51c45b38844341e4e50 AS tools
WORKDIR /src
COPY docker/tools/go.mod docker/tools/go.sum ./
RUN go mod download
COPY docker/tools ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/ github.com/restic/restic/cmd/restic

FROM ubuntu:26.04@sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd
# Pebble comes with the image of Ubuntu and starts nothing here. What is not there needs no fixes.
RUN rm -f /usr/bin/pebble && apt-get update && apt-get --yes upgrade \
  && apt-get install --yes --no-install-recommends ca-certificates postgresql-client-18 tzdata \
  && rm -rf /var/lib/apt/lists/*
COPY --from=tools /out/restic /usr/local/bin/restic
COPY --chmod=755 docker/backup/petakeu-backup.sh /usr/local/bin/petakeu-backup
USER 1000:1000
ENTRYPOINT ["petakeu-backup"]
CMD ["schedule"]
