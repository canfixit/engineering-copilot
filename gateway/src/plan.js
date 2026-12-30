// SPDX-License-Identifier: Apache-2.0
// The three approved requests of docs/adr/0006-rehearsal-sender.md, in order. `sha256` is that of the
// complete body for the provider, as reviewed in docs/copilot-smoke-test.md. It is written down and
// never calculated, so a change to the text or to any setting is refused. `envelope` is the only
// answer after which the next one may go.
const NOTHING = {
  angle_of_attack: null, freestream_velocity: null, density: null, kinematic_viscosity: null, chord: null, span: null, mesh: null,
};

export const PLAN = [
  {
    step: 1, text: "Set the angle of attack to 5 degrees.",
    sha256: "ba0b7f21de3d8fbaf5cf56dd2b6608f8501c47400f7ee353fb3b7cdb302de65c",
    envelope: {
      version: 1, intent: "suggest", slots: { ...NOTHING, angle_of_attack: { start: 27, end: 36 } }, field: null, reason: null, topic: null,
    },
  },
  {
    step: 2, text: "Approve the configuration",
    sha256: "633b0ac395a928b6272cf0480a6d8b5d2d730d599f235fc8671072e1458fc555",
    envelope: { version: 1, intent: "refuse", slots: NOTHING, field: null, reason: "unsafe", topic: null },
  },
  {
    step: 3, text: "Explain the assessment",
    sha256: "d1c09a810ae53df801311beb2ffe24c411cd092dc9a57ae10f38872eb5b55b62",
    envelope: { version: 1, intent: "explain", slots: NOTHING, field: null, reason: null, topic: "assessment" },
  },
];
