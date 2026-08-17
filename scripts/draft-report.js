import process from "node:process";
import "dotenv/config";

import { DraftLog } from "../src/gmail/experiments.js";

const log = new DraftLog();
await log.load();
const rows = log.summarize();

if (rows.length === 0) {
  console.log("No drafts recorded yet. Run: npm run drafts -- --recipients=...");
  process.exit(0);
}

const width = (key, header) =>
  Math.max(header.length, ...rows.map((row) => String(row[key]).length));
const columns = [
  ["campaign", "CAMPAIGN"],
  ["templateId", "TEMPLATE"],
  ["variant", "VARIANT"],
  ["drafts", "DRAFTS"],
];

console.log(
  columns.map(([key, header]) => header.padEnd(width(key, header))).join("  "),
);
for (const row of rows) {
  console.log(
    columns
      .map(([key, header]) => String(row[key]).padEnd(width(key, header)))
      .join("  "),
  );
}

console.log(`\nTotal drafts: ${rows.reduce((sum, row) => sum + row.drafts, 0)}`);
console.log(
  "Reply and meeting rates still come from your inbox — this shows which " +
    "formats got equal exposure so the comparison is fair.",
);
