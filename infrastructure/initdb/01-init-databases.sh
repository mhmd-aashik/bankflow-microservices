#!/bin/sh
# Creates the five BankFlow databases and one dedicated role per database.
# Runs once from the Postgres image entrypoint on first initialization.
# Each role can log in only to its own database and owns its public schema;
# PUBLIC access is revoked so other service roles cannot connect.
set -eu

provision_database() {
  db_name="$1"
  db_user="$2"
  db_password="$3"

  if [ -z "$db_user" ] || [ -z "$db_password" ]; then
    echo "ERROR: missing user or password for ${db_name}" >&2
    exit 1
  fi

  # Create role and database using psql's format()/identifier quoting so
  # values are safely escaped regardless of their contents.
  psql -v ON_ERROR_STOP=1 \
    --username "$POSTGRES_USER" \
    --dbname postgres \
    -v db_name="$db_name" \
    -v db_user="$db_user" \
    -v db_password="$db_password" <<-'SQL'
	SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'db_user', :'db_password')
	WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'db_user')
	\gexec
	SELECT format('CREATE DATABASE %I OWNER %I', :'db_name', :'db_user')
	WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db_name')
	\gexec
	REVOKE ALL ON DATABASE :"db_name" FROM PUBLIC;
	ALTER DATABASE :"db_name" OWNER TO :"db_user";
	GRANT ALL PRIVILEGES ON DATABASE :"db_name" TO :"db_user";
SQL

  # Lock down the public schema inside the service database as well.
  psql -v ON_ERROR_STOP=1 \
    --username "$POSTGRES_USER" \
    --dbname "$db_name" \
    -v db_user="$db_user" <<-'SQL'
	REVOKE ALL ON SCHEMA public FROM PUBLIC;
	ALTER SCHEMA public OWNER TO :"db_user";
	GRANT ALL ON SCHEMA public TO :"db_user";
SQL
}

provision_database account_db "$ACCOUNT_DB_USER" "$ACCOUNT_DB_PASSWORD"
provision_database transfer_db "$TRANSFER_DB_USER" "$TRANSFER_DB_PASSWORD"
provision_database ledger_db "$LEDGER_DB_USER" "$LEDGER_DB_PASSWORD"
provision_database notification_db "$NOTIFICATION_DB_USER" "$NOTIFICATION_DB_PASSWORD"
provision_database audit_db "$AUDIT_DB_USER" "$AUDIT_DB_PASSWORD"

echo "BankFlow databases provisioned."
