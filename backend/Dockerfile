FROM golang:alpine AS builder

WORKDIR /app

# Copy dependency manifests
COPY go.mod go.sum ./
RUN go mod download

# Copy source code
COPY . .

# Build server and sync_server binaries
RUN CGO_ENABLED=0 GOOS=linux go build -o server ./cmd/server && \
    CGO_ENABLED=0 GOOS=linux go build -o sync_server ./cmd/sync_server

# Final lightweight runtime image
FROM alpine:latest

# Install ca-certificates and tzdata so HTTPS requests and Europe/Berlin timezone lookups work smoothly
RUN apk --no-cache add ca-certificates tzdata

# Create dedicated unprivileged app user
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

WORKDIR /app
COPY --from=builder /app/server .
COPY --from=builder /app/sync_server .
RUN chown -R appuser:appgroup /app

USER appuser:appgroup

EXPOSE 8080

CMD ["./server"]
