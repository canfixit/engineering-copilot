// SPDX-License-Identifier: Apache-2.0
// What nginx.conf cannot express. For nginx an empty header is the same as none.

/** Every Sec-Fetch-Site header as it was sent, each in brackets, or "" if there is none. */
function fetchSite(request) {
  return request.rawHeadersIn
    .filter((header) => header[0].toLowerCase() === "sec-fetch-site")
    .map((header) => `[${header[1]}]`)
    .join("");
}

export default { fetchSite };
