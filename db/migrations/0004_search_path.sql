-- Supabase advisor 0011: pin search_path on every kmc function (defence against search_path hijacking).
alter function kmc.current_org() set search_path = kmc, pg_temp;
alter function kmc.current_actor() set search_path = kmc, pg_temp;
alter function kmc.touch_updated_at() set search_path = kmc, pg_temp;
alter function kmc.block_mutation() set search_path = kmc, pg_temp;
alter function kmc.agent_config_guard() set search_path = kmc, pg_temp;
alter function kmc.task_transition_guard() set search_path = kmc, pg_temp;
alter function kmc.task_dep_no_cycle() set search_path = kmc, pg_temp;
alter function kmc.content_version_hash(text, text, jsonb, uuid[], text[]) set search_path = kmc, pg_temp;
alter function kmc.content_version_before_insert() set search_path = kmc, pg_temp;
alter function kmc.content_version_supersede() set search_path = kmc, pg_temp;
alter function kmc.budget_period(text) set search_path = kmc, pg_temp;
alter function kmc.reserve_budget(text[], numeric, uuid) set search_path = kmc, pg_temp;
alter function kmc.settle_budget(uuid, numeric) set search_path = kmc, pg_temp;
alter function kmc.release_budget(uuid) set search_path = kmc, pg_temp;
alter function kmc.reconcile_reservation(uuid, numeric) set search_path = kmc, pg_temp;
