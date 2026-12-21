#!/usr/bin/env node

import { main } from '../dist/index.js';

main().catch((error) => {
  process.stderr.write(
    `[easyformsubmit-mcp] Fatal error: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
