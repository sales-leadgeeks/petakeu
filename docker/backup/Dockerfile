# Database client, restic and one script. For `backup` and `restore` in docker-compose.prod.yml.
FROM golang:1.27-bookworm@sha256:d545147393d9f53226bb60624f0f53a6173493c9d3eb456ec800e15b9152036e AS tools
WORKDIR /src
COPY docker/tools/go.mod docker/tools/go.sum ./
RUN go mod download
COPY docker/tools ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/ github.com/restic/restic/cmd/restic

FROM ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09
RUN apt-get update && apt-get --yes upgrade \
  && apt-get install --yes --no-install-recommends ca-certificates postgresql-client-16 tzdata \
  && rm -rf /var/lib/apt/lists/*
COPY --from=tools /out/restic /usr/local/bin/restic
COPY --chmod=755 docker/backup/petakeu-backup.sh /usr/local/bin/petakeu-backup
USER 1000:1000
ENTRYPOINT ["petakeu-backup"]
CMD ["schedule"]
