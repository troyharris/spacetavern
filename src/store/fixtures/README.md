# Migration fixtures

`phase0.db` is a checked-in database from the Phase 0 schema (migration 001 only). Migration
tests copy it to a temporary path before upgrading it; never modify the fixture in place.
