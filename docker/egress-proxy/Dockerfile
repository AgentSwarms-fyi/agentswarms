# AgentSwarms — egress-proxy: the sandboxes' only way out, on Compose, ECS
# and EKS.
#
# Smokescreen (Stripe, MIT), which replaced squid (GPL-2.0) so that everything
# the install runs is permissively licensed. It is built for this job: an HTTP
# and CONNECT proxy that checks each request's host against an allow-list,
# resolves the name itself, checks every address it resolves to, and connects
# to the address it checked, so a name cannot be re-pointed at a private or
# metadata address between the check and the connection.
#
# aclgen (here) turns the allow-list the app writes or serves into
# Smokescreen's ACL and address flags; egress-proxy.sh runs both:
#
#   Compose:  -e EGRESS_LISTS_DIR=/etc/agentswarms/egress, the app's files
#             mounted read-only; the app restarts the container on a change.
#   ECS, EKS: -e EGRESS_PULL_URL=http://app.internal/api/notebook/runtime/egress
#             -e EGRESS_PULL_TOKEN=…; it pulls the list and picks up changes.
#
# Both Go builds come from pinned sources: Smokescreen at its v1.0.1 tag
# (2026-11-25), on the Go its go.mod asks for. aclgen's tests run in the build.
FROM golang:1.26.11-alpine3.24@sha256:ecb67f987aa1a57794c91d19ade7ae0209f2f0f5496aaef9e6ae85ddf92d02ab AS build
ENV CGO_ENABLED=0 GOFLAGS=-trimpath
RUN go install -ldflags='-s -w' github.com/stripe/smokescreen@v1.0.1
WORKDIR /src/aclgen
COPY aclgen/ ./
RUN go vet ./... && go test ./... && go build -ldflags='-s -w' -o /go/bin/aclgen .

FROM alpine:3.25.0@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc
RUN apk upgrade --no-cache \
 && apk add --no-cache curl ca-certificates \
 && addgroup -S -g 10002 egress \
 && adduser -S -D -H -u 10002 -G egress egress \
 && mkdir -p /var/lib/egress \
 && chown egress:egress /var/lib/egress

COPY --from=build /go/bin/smokescreen /go/bin/aclgen /usr/local/bin/
COPY egress-proxy.sh /usr/local/bin/egress-proxy.sh

# Unprivileged from the start: it binds 3128 and reads its lists, nothing else.
# Numeric, so Kubernetes' runAsNonRoot can check it (a name it cannot).
USER 10002:10002
EXPOSE 3128

ARG AGENTSWARMS_VERSION=dev
ARG AGENTSWARMS_REVISION=
ENV AGENTSWARMS_VERSION=$AGENTSWARMS_VERSION \
    AGENTSWARMS_REVISION=$AGENTSWARMS_REVISION

ENTRYPOINT ["/bin/sh", "/usr/local/bin/egress-proxy.sh"]
