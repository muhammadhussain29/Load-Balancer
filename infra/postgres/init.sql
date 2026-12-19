-- Executed once when the Postgres volume is first initialised.
-- Separate database used by the backend's automated test suite.
CREATE DATABASE nexus_test OWNER nexus;
