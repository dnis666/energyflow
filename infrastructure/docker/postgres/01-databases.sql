CREATE USER financial WITH PASSWORD 'financial_local';
CREATE USER trading WITH PASSWORD 'trading_local';
CREATE USER commercial WITH PASSWORD 'commercial_local';
CREATE USER intelligence WITH PASSWORD 'intelligence_local';
CREATE USER keycloak WITH PASSWORD 'keycloak_local';
CREATE DATABASE energyflow_financial OWNER financial;
CREATE DATABASE energyflow_trading OWNER trading;
CREATE DATABASE energyflow_commercial OWNER commercial;
CREATE DATABASE energyflow_intelligence OWNER intelligence;
CREATE DATABASE keycloak OWNER keycloak;

\c energyflow_financial
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
\c energyflow_trading
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
\c energyflow_commercial
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
\c energyflow_intelligence
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
