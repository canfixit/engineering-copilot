// SPDX-License-Identifier: Apache-2.0
// What nginx.conf cannot express. For nginx an empty header is the same as none.

/** Every header with one of these names as it was sent, each in brackets, or "" if there is none. */
const sent = (...names) => (request) => request.rawHeadersIn
  .filter((header) => names.includes(header[0].toLowerCase()))
  .map((header) => `[${header[1]}]`)
  .join("");

export default {
  origin: sent("origin"),
  fetchSite: sent("sec-fetch-site"),
  override: sent("x-http-method-override", "x-http-method", "x-method-override"),
};
