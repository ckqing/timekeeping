FROM node:24-bookworm-slim AS web
WORKDIR /src
COPY web/package.json web/package-lock.json ./
RUN --mount=type=secret,id=build_ca,target=/etc/ssl/certs/ca-certificates.crt \
    NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM golang:1.26-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN --mount=type=secret,id=build_ca,target=/etc/ssl/certs/ca-certificates.crt go mod download
COPY *.go ./
COPY mysql/races.sql mysql/
RUN CGO_ENABLED=0 go build -trimpath -o /timekeeping .

FROM scratch
COPY --from=build /timekeeping /timekeeping
COPY --from=web /src/dist /web
ENV WEB_DIR=/web
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/timekeeping"]
