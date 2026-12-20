#!/bin/bash
# An RDS-shaped server: the superuser (rdsadmin) is the provider's, and the
# admin the customer gets can create roles and databases but is not a
# superuser. It is called what deploy/aws calls it, and not postgres: GoTrue's
# migrations name a role postgres, and a stand-in whose admin happened to have
# that name passed where a real RDS refused. RDS_BYPASSRLS=yes gives that admin
# BYPASSRLS, so it may grant it to service_role, as RDS's master user may.
#
# Every connection over the network is TLS (rds.force_ssl), with a certificate
# from an authority nobody knows unless they are given it, as Amazon's is not
# in the images that connect.
set -euo pipefail
attrs="LOGIN CREATEROLE CREATEDB"
[ "${RDS_BYPASSRLS:-no}" = "yes" ] && attrs="$attrs BYPASSRLS"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
CREATE ROLE "$RDS_ADMIN" $attrs PASSWORD '${MASTER_PASSWORD}';
ALTER DATABASE postgres OWNER TO "$RDS_ADMIN";
-- RDS lets its admin create the extensions on its allowed list, trusted or
-- not; a plain Postgres lets only a superuser create an untrusted one.
-- pgvector is on RDS's list and untrusted here (measured), so the provider's
-- superuser creates it, standing in for that allowance. The bootstrap's own
-- CREATE EXTENSION then finds it.
CREATE EXTENSION IF NOT EXISTS vector;
SQL
install -m 0600 /tls/server.key "$PGDATA/server.key"
install -m 0600 /tls/server.crt "$PGDATA/server.crt"
cat >>"$PGDATA/postgresql.conf" <<'CONF'
ssl = on
ssl_cert_file = 'server.crt'
ssl_key_file = 'server.key'
CONF
sed -i 's/^host /hostssl /' "$PGDATA/pg_hba.conf"
echo "rds-like: admin '$RDS_ADMIN' created with: $attrs; TLS only"
