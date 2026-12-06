process.env.APP_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://kmc_owner:kmc_owner_local@127.0.0.1:5432/kmc_test";
process.env.ALLOW_PRIVATE_FETCH = "1";
process.env.WORKER_LEASE_SEC = "5";
process.env.TASK_TIMEOUT_MS = "20000";
delete process.env.ANTHROPIC_API_KEY;
delete process.env.AI_MODE;
