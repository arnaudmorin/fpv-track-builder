# syntax=docker/dockerfile:1

# ---- build ----------------------------------------------------------------
FROM golang:1.23-alpine AS build
WORKDIR /src
COPY go.mod ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags '-s -w' -o /out/fpv-track-builder .

# ---- run ------------------------------------------------------------------
# distroless: no shell, runs as non-root. The server only serves the page;
# tracks are saved in the browser, so there is nothing to persist here.
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/fpv-track-builder /fpv-track-builder
EXPOSE 8082
USER nonroot:nonroot
ENTRYPOINT ["/fpv-track-builder"]
CMD ["-addr", "0.0.0.0:8082"]
