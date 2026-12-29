// SPDX-License-Identifier: Apache-2.0

/** `work`, or the reason of `signal` as soon as it is aborted, even if `work` takes no notice. */
export function until(signal, work) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => { reject(signal.reason); }, { once: true });
    work.then(resolve, reject);
  });
}
