// SPDX-License-Identifier: Apache-2.0
import HISTORY_0 from "./data/history-0.csv?raw";
import HISTORY from "./data/history-5.csv?raw";
import WALL_0 from "./data/wall-0.csv?raw";
import WALL from "./data/wall-5.csv?raw";

export { HISTORY, HISTORY_0, WALL, WALL_0 };
export const csv = (text: string) => new Response(text, { headers: { "Content-Type": "text/csv; charset=utf-8" } });
