# syntax=docker/dockerfile:1

# ---- build ----------------------------------------------------------------
FROM golang:1.23-alpine AS build
WORKDIR /src
COPY go.mod ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags '-s -w' -o /out/fpv-track-builder . \
 && mkdir -p /out/data

# ---- run ------------------------------------------------------------------
# distroless: no shell, runs as non-root (uid 65532)
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/fpv-track-builder /fpv-track-builder
# tracks are stored here; owned by the non-root user so a named volume is writable
COPY --from=build --chown=65532:65532 /out/data /data
VOLUME ["/data"]
EXPOSE 8082
USER nonroot:nonroot
ENTRYPOINT ["/fpv-track-builder"]
CMD ["-addr", "0.0.0.0:8082", "-data", "/data"]
