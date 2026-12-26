// SPDX-License-Identifier: Apache-2.0
import HISTORY from "./data/history-5.csv?raw";
import WALL from "./data/wall-5.csv?raw";

export { HISTORY, WALL };
export const csv = (text: string) => new Response(text, { headers: { "Content-Type": "text/csv; charset=utf-8" } });
