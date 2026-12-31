console.log(String((Bun.cron.parse("0 0 * * *", 0) as any).toTemporalInstant()));
