// SPDX-License-Identifier: Apache-2.0
import dns from "node:dns";
import https from "node:https";

/**
 * Sends one request on a connection of its own. Node follows no redirect, tries nothing again and
 * uses no proxy here. `signal` ends all of it, including looking up the name. With `ca`, only that
 * certificate is trusted, and otherwise those that come with Node. With `through`, the connection goes to the
 * address of that name, and everything else stays that of `url`: the port, the name in TLS, the name that the
 * certificate has to have, and `Host`.
 */
export const sending = ({ ca, through } = {}) => ({ url, method, headers, body }, signal) => new Promise((resolve, reject) => {
  const lookup = through && ((name, options, done) => { dns.lookup(through, options, done); });
  https.request(url, { method, headers, signal, ca, ...(lookup && { lookup }), agent: false, rejectUnauthorized: true, minVersion: "TLSv1.2" },
    (response) => { resolve({ status: response.statusCode, headers: response.headers, body: response }); })
    .on("error", reject)
    .end(body);
});
