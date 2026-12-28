// SPDX-License-Identifier: Apache-2.0
// The published files themselves. scripts/test-frontend.sh mounts them where this path leads.
import BASELINE_0 from "../../results/baseline/data/history-0.csv?raw";
import BASELINE_5 from "../../results/baseline/data/history-5.csv?raw";
import WALL_0 from "./data/wall-0.csv?raw";
import WALL from "./data/wall-5.csv?raw";

// They have CRLF line endings, and tests cut and join lines with LF.
const HISTORY_0 = BASELINE_0.replaceAll("\r\n", "\n");
const HISTORY = BASELINE_5.replaceAll("\r\n", "\n");

export { HISTORY, HISTORY_0, WALL, WALL_0 };
export const csv = (text: string) => new Response(text, { headers: { "Content-Type": "text/csv; charset=utf-8" } });
