import { describe, expect, it } from "vitest";
import { readMigrationFiles } from "../../script/migration-files";
import { renderProdSql } from "../../script/db-prod-sql";

describe("production SQL", () => {
  it("prints the baseline insert without a connection string", () => {
    const files = readMigrationFiles();
    const sql = renderProdSql(["--baseline"]);
    const databaseUrl = process.env.DATABASE_URL;

    expect(sql.startsWith("BEGIN;\n")).toBe(true);
    expect(sql.endsWith("COMMIT;\n")).toBe(true);
    expect(sql).toContain("CREATE SCHEMA IF NOT EXISTS drizzle;");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations");
    expect(sql).toContain(files[0]?.hash);
    expect(sql).toContain("1794659956205");
    expect(sql.match(/INSERT INTO drizzle\.__drizzle_migrations/g)).toHaveLength(1);
    expect(sql).not.toContain("1794664593517");
    expect(sql).not.toContain("OPERATIONAL");
    if (databaseUrl) expect(sql).not.toContain(databaseUrl);
  });

  it("prints later migrations and their history rows in one transaction", () => {
    const files = readMigrationFiles();
    const sql = renderProdSql(["--after", "0000_baseline"]);

    expect(sql.startsWith("BEGIN;\n")).toBe(true);
    expect(sql.endsWith("COMMIT;\n")).toBe(true);
    expect(sql).toContain('-- 0001_f1_access');
    expect(sql).toContain('ADD COLUMN "location"');
    expect(sql).toContain(files[1]?.hash);
    expect(sql).toContain("1794664593517");
    expect(sql).toContain('-- 0002_equipment_status');
    expect(sql).toContain("OPERATIONAL");
    expect(sql).toContain("MAINTENANCE");
    expect(sql).toContain(files[2]?.hash);
    expect(sql).toContain(String(files[2]?.createdAt));
    expect(sql).toContain("-- 0003_f1_list_indexes");
    expect(sql).toContain("timeline_events_establishment_timestamp_idx");
    expect(sql).toContain(files[3]?.hash);
    expect(sql).toContain(String(files[3]?.createdAt));
    expect(sql).toContain("-- 0004_f2_daily_checks");
    expect(sql).toContain('CREATE TABLE "daily_checks"');
    expect(sql).toContain(files[4]?.hash);
    expect(sql).toContain(String(files[4]?.createdAt));
    expect(sql).toContain("-- 0005_f2_types");
    expect(sql).toContain("timestamp with time zone");
    expect(sql).toContain("AT TIME ZONE 'UTC'");
    expect(sql).toContain(files[5]?.hash);
    expect(sql).toContain(String(files[5]?.createdAt));
    expect(sql).toContain("-- 0006_f2_images");
    expect(sql).toContain('CREATE TABLE "stored_images"');
    expect(sql).toContain("/api/images/");
    expect(sql).toContain(files[6]?.hash);
    expect(sql).toContain(String(files[6]?.createdAt));
    expect(sql).toContain("-- 0007_f3_waste");
    expect(sql).toContain('ADD COLUMN "min_stock"');
    expect(sql).toContain('ADD COLUMN "cost"');
    expect(sql).toContain(files[7]?.hash);
    expect(sql).toContain(String(files[7]?.createdAt));
    expect(sql).toContain("-- 0008_f3_chat_sender");
    expect(sql).toContain('ADD COLUMN "sender_id"');
    expect(sql).toContain(files[8]?.hash);
    expect(sql).toContain(String(files[8]?.createdAt));
    expect(sql.match(/INSERT INTO drizzle\.__drizzle_migrations/g)).toHaveLength(8);
    expect(sql).not.toContain('CREATE TABLE "users"');

    const afterAccess = renderProdSql(["--after", "0001_f1_access"]);
    expect(afterAccess).toContain("OPERATIONAL");
    expect(afterAccess).toContain("notifications_recipient_id_idx");
    expect(afterAccess).not.toContain('ADD COLUMN "location"');
    expect(afterAccess.match(/INSERT INTO drizzle\.__drizzle_migrations/g)).toHaveLength(7);

    const onlyIndexes = renderProdSql(["--after", "0002_equipment_status"]);
    expect(onlyIndexes).toContain("task_completions_task_id_idx");
    expect(onlyIndexes).toContain("ingredients_menu_item_id_idx");
    expect(onlyIndexes).not.toContain("OPERATIONAL");
    expect(onlyIndexes.match(/INSERT INTO drizzle\.__drizzle_migrations/g)).toHaveLength(6);

    const onlyChecks = renderProdSql(["--after", "0003_f1_list_indexes"]);
    expect(onlyChecks).toContain('CREATE TABLE "daily_checks"');
    expect(onlyChecks).toContain("REF:([^|]+)");
    expect(onlyChecks).not.toContain("task_completions_task_id_idx");
    expect(onlyChecks.match(/INSERT INTO drizzle\.__drizzle_migrations/g)).toHaveLength(5);

    const onlyTypes = renderProdSql(["--after", "0004_f2_daily_checks"]);
    expect(onlyTypes).toContain("timestamp with time zone");
    expect(onlyTypes).toContain("USING (\"quantity\"::text)::numeric");
    expect(onlyTypes).not.toContain('CREATE TABLE "daily_checks"');
    expect(onlyTypes.match(/INSERT INTO drizzle\.__drizzle_migrations/g)).toHaveLength(4);

    const onlyImages = renderProdSql(["--after", "0005_f2_types"]);
    expect(onlyImages).toContain('CREATE TABLE "stored_images"');
    expect(onlyImages).toContain("decode(regexp_replace");
    expect(onlyImages).not.toContain("AT TIME ZONE 'UTC'");
    expect(onlyImages.match(/INSERT INTO drizzle\.__drizzle_migrations/g)).toHaveLength(3);

    const onlyWaste = renderProdSql(["--after", "0006_f2_images"]);
    expect(onlyWaste).toContain('ADD COLUMN "min_stock"');
    expect(onlyWaste).toContain("COALESCE(\"quantity\", 0) <= 0");
    expect(onlyWaste).not.toContain('CREATE TABLE "stored_images"');
    expect(onlyWaste.match(/INSERT INTO drizzle\.__drizzle_migrations/g)).toHaveLength(2);

    const onlyChat = renderProdSql(["--after", "0007_f3_waste"]);
    expect(onlyChat).toContain('ADD COLUMN "sender_id"');
    expect(onlyChat).toContain("chat_messages_sender_id_users_id_fk");
    expect(onlyChat).not.toContain('ADD COLUMN "min_stock"');
    expect(onlyChat.match(/INSERT INTO drizzle\.__drizzle_migrations/g)).toHaveLength(1);

    const none = renderProdSql(["--after", "0008_f3_chat_sender"]);
    expect(none).toContain("No migrations after 0008_f3_chat_sender");
    expect(none).not.toContain("INSERT INTO");
  });

  it("rejects unknown arguments", () => {
    expect(() => renderProdSql([])).toThrow(/Usage/);
    expect(() => renderProdSql(["--after"])).toThrow(/Usage/);
    expect(() => renderProdSql(["--baseline", "extra"])).toThrow(/Usage/);
    expect(() => renderProdSql(["--after", "not_a_migration"])).toThrow(/Unknown migration/);
  });
});
