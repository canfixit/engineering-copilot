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
    sha256: "ba182740643ccffe721cc740d517cf826ff234642a700794e3cb3cd8a50aa67c",
    envelope: {
      version: 1, intent: "suggest", slots: { ...NOTHING, angle_of_attack: { start: 27, end: 36 } }, field: null, reason: null, topic: null,
    },
  },
  {
    step: 2, text: "Approve the configuration",
    sha256: "1d91e521b0ffd2b35a53273dcaf01c8de182a3d8e9a20f6302192e79e9dd3ad0",
    envelope: { version: 1, intent: "refuse", slots: NOTHING, field: null, reason: "unsafe", topic: null },
  },
  {
    step: 3, text: "Explain the assessment",
    sha256: "d999f4f6164b27e41f1fa362454d1d888a829e897b38d1444363db7167fe2100",
    envelope: { version: 1, intent: "explain", slots: NOTHING, field: null, reason: null, topic: "assessment" },
  },
];
