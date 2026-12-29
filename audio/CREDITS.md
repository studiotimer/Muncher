# Muncher audio assets

All placeholder one-shot effects are sourced from Kenney's [Interface Sounds](https://kenney.nl/assets/interface-sounds) pack (CC0 1.0), retrieved from [GeorgeQLe/assets-sfx-ui](https://github.com/GeorgeQLe/assets-sfx-ui/tree/main/assets/kenney/interface-sounds/Audio). See [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). No attribution is required, but the source is documented for traceability. Files were converted to 24 kHz mono PCM WAV, trimmed at the edges with short fades and peak-adjusted individually for gameplay.

| Game asset | Original Kenney file |
|---|---|
| `audio/popA.wav` | `pluck_001.ogg` |
| `audio/popB.wav` | `pluck_002.ogg` |
| `audio/death.wav` | `glass_004.ogg` |
| `audio/crystal.wav` | `glass_002.ogg` |
| `audio/clear.wav` | `confirmation_004.ogg` |
| `audio/capture.wav` | `drop_003.ogg` |
| `audio/bonus.wav` | `confirmation_002.ogg` |
| `audio/life.wav` | `confirmation_003.ogg` |
| `audio/ready.wav` | `open_002.ogg` |
| `audio/combo.wav` | `select_005.ogg` |
| `audio/equip.wav` | `switch_004.ogg` |
| `audio/dash.wav` | `scratch_003.ogg` |
| `audio/danger.wav` | `error_004.ogg` |

## Replacing the assets

Export an original one-shot as PCM WAV, preferably 48 kHz / 24-bit for your editing master. Replace the corresponding file with the same name. The runtime fetches and decodes the entire set before gameplay. The asset manifest is the SFX_FILES object in game.js. Music is still the existing original procedural three-stem soundtrack. The previous procedural effects remain only as a fallback if any file cannot load. A new version of the game should include the new assets and updated credits and SHA-256 snapshot.
