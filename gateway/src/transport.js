// SPDX-License-Identifier: Apache-2.0
import https from "node:https";

/**
 * Sends one request on a connection of its own. Node follows no redirect, tries nothing again and
 * uses no proxy here. `signal` ends all of it, including looking up the name. With `ca`, only that
 * certificate is trusted, and otherwise those that come with Node.
 */
export const sending = (ca) => ({ url, method, headers, body }, signal) => new Promise((resolve, reject) => {
  https.request(url, { method, headers, signal, ca, agent: false, rejectUnauthorized: true, minVersion: "TLSv1.2" },
    (response) => { resolve({ status: response.statusCode, headers: response.headers, body: response }); })
    .on("error", reject)
    .end(body);
});
export const send = sending();
