# AgentSwarms — object-store: the lake's S3 store on Compose.
#
# SeaweedFS (Apache-2.0), which replaced SILO (AGPL-3.0), with one addition:
# nginx (BSD-2-Clause) as a plain TCP forwarder in front of it.
#
# Why the forwarder. SeaweedFS's parts (master, volume, filer) answer without
# authentication, and its S3 gateway's gRPC port, which listens wherever the
# gateway does, takes PutIdentity: anyone who reaches it can add an S3 user.
# So every SeaweedFS listener is bound to loopback, and nginx forwards port
# 9000 to the S3 API alone. A forwarder at the TCP level passes the request's
# bytes unchanged, so S3 signatures (which cover the Host header) still match.
#
# Also used by the minio-init one-shot, which creates the bucket with curl.
#
# The base is pinned by digest (R406); Dependabot proposes the next one, and
# Alpine's security updates are applied at build time.
FROM chrislusf/seaweedfs:4.56@sha256:01e431db4f26c46be5c9a038e52931e7a067066b4d1fa3cbf08f720481f8466d

RUN apk upgrade --no-cache \
 && apk add --no-cache nginx nginx-mod-stream curl \
 && mkdir -p /etc/agentswarms/objectstore

COPY start.sh create-bucket.sh nginx.conf /etc/agentswarms/objectstore/
# Read by the master from /etc/seaweedfs: grow a bucket one volume at a time.
COPY master.toml /etc/seaweedfs/master.toml

# The image's own unprivileged user (seaweed), which owns /data. Numeric, so
# Kubernetes' runAsNonRoot can check it (a name it cannot).
USER 1000:1000
EXPOSE 9000
ENTRYPOINT ["/bin/sh", "/etc/agentswarms/objectstore/start.sh"]
