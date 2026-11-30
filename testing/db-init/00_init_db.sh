#!/bin/bash
set -e

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

    DO \$$
    BEGIN
        IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'thweb_app') THEN
            CREATE USER thweb_app WITH PASSWORD '${THWEB_DB_APP_PASSWORD:-thweb_app_dev_secret}';
        ELSE
            ALTER USER thweb_app WITH PASSWORD '${THWEB_DB_APP_PASSWORD:-thweb_app_dev_secret}';
        END IF;

        IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'thweb_sync_ro') THEN
            CREATE USER thweb_sync_ro WITH PASSWORD '${THWEB_SYNC_RO_DB_PASSWORD:-${THWEB_DB_APP_PASSWORD:-thweb_app_dev_secret}}' CONNECTION LIMIT 10;
        ELSE
            ALTER USER thweb_sync_ro WITH PASSWORD '${THWEB_SYNC_RO_DB_PASSWORD:-${THWEB_DB_APP_PASSWORD:-thweb_app_dev_secret}}' CONNECTION LIMIT 10;
        END IF;
        ALTER ROLE thweb_sync_ro SET default_transaction_read_only = on;
    END
    \$$;

    ALTER USER thweb_app CREATEDB;
    GRANT CONNECT ON DATABASE thweb TO thweb_app, thweb_sync_ro;
    GRANT USAGE, CREATE ON SCHEMA public TO thweb_app;
    GRANT USAGE ON SCHEMA public TO thweb_sync_ro;
    GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO thweb_app;
    GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO thweb_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO thweb_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO thweb_app;

    DO \$$
    DECLARE
        tbl TEXT;
    BEGIN
        FOREACH tbl IN ARRAY ARRAY[
            'users', 'roles', 'user_roles', 'calendar_events',
            'meal_plan_from_sheets', 'meal_allergens', 'families', 'parents',
            'children', 'children_group_changes', 'employees', 'jobs',
            'parent_jobs', 'employee_jobs'
        ] LOOP
            IF EXISTS (SELECT FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = tbl) THEN
                EXECUTE format('GRANT SELECT ON TABLE %I TO thweb_sync_ro', tbl);
            END IF;
        END LOOP;
        IF EXISTS (SELECT FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = 'user_sync_tokens') THEN
            REVOKE SELECT ON TABLE user_sync_tokens FROM thweb_sync_ro;
            GRANT SELECT (id, user_email, user_id, token_hash, label, created_at, updated_at) ON TABLE user_sync_tokens TO thweb_sync_ro;
        END IF;
    END
    \$$;
EOSQL

# Pre-create worker test databases (thweb_0 to thweb_15) for parallel E2E test isolation
for i in $(seq 0 15); do
    DB_NAME="thweb_$i"
    psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
        SELECT 'CREATE DATABASE $DB_NAME OWNER thweb_app'
        WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '$DB_NAME')\gexec
        GRANT ALL PRIVILEGES ON DATABASE $DB_NAME TO thweb_app;
        GRANT CONNECT ON DATABASE $DB_NAME TO thweb_sync_ro;
EOSQL
    psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$DB_NAME" <<-EOSQL
        CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
        GRANT CONNECT ON DATABASE $DB_NAME TO thweb_app, thweb_sync_ro;
        GRANT USAGE, CREATE ON SCHEMA public TO thweb_app;
        GRANT USAGE ON SCHEMA public TO thweb_sync_ro;
        GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO thweb_app;
        GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO thweb_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO thweb_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO thweb_app;
EOSQL
done
