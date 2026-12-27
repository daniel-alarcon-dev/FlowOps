import "dotenv/config";
import { bootstrapSystemAdmin } from "../api/bootstrap";

async function main(): Promise<void> {
  await bootstrapSystemAdmin();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
