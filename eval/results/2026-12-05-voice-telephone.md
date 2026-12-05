# Voice eval: 16 kHz vs 8 kHz telephone clips (#14, #43)

**Synthetic voices (Piper de_DE-thorsten-medium, fr_FR-siwis-medium), one voice per language: cleaner than real callers, and the German voice mispronounces some compounds (Grippeimpfung, Impfausweis) and is heard as '5 und 50' for 55. Telephone copies made by eval/voice/telephone_clips.py (8 kHz, 300-3400 Hz, G.711 mu-law); no noise, echo, packet loss or Bluetooth codec. Swiss German not covered (no clips). p07_de switches from German to French while the language is fixed to de. Text-only ceiling of the same engine (voice_score.py --transcripts-only): de 29/31, fr 29/31 fields. Timing: one run per condition, run one after the other on a laptop on a balanced power plan with background apps; the same clip took up to about 2.8x longer in either direction between runs (p03_de 7.86 s at 16 kHz vs 3.21 s telephone; p04_de 2.56 s vs 7.13 s), so the timing difference between conditions is not established.**

Made by `eval/voice_compare.py` from `eval/voice_score.py` runs. Every number below has its N.

- **16 kHz**: run 2026-12-04T23:43:41Z at eval commit a2741b5-dirty, 16 clips; speech-to-text: faster-whisper 1.2.1 `small` (cpu, int8, beam 5, cpu_threads 0, language fixed per clip, VAD off) on 13th Gen Intel(R) Core(TM) i7-13700H (20 logical CPUs), model load 2.543 s; fields: `/api/ask`.
- **8 kHz telephone**: run 2026-12-04T23:46:06Z at eval commit a2741b5-dirty, 16 clips; speech-to-text: faster-whisper 1.2.1 `small` (cpu, int8, beam 5, cpu_threads 0, language fixed per clip, VAD off) on 13th Gen Intel(R) Core(TM) i7-13700H (20 logical CPUs), model load 2.857 s; fields: `/api/ask`.

| Group | Condition | Clips (failed) | Word error rate | Fields correct | Seconds to transcript p50 / p95 / max | Real-time factor |
|---|---|---|---|---|---|---|
| de | 16 kHz | 8 (0) | 37.8% (74/196 words; S 45, D 13, I 16) | 12/31 (38.7%) | 3.01 / 7.86 / 7.86 s (N=8) | 0.4882 |
| de | 8 kHz telephone | 8 (0) | 37.2% (73/196 words; S 49, D 10, I 14) | 12/31 (38.7%) | 7.13 / 12.00 / 12.00 s (N=8) | 0.8177 |
| fr | 16 kHz | 8 (0) | 5.7% (13/227 words; S 8, D 1, I 4) | 27/31 (87.1%) | 3.35 / 7.41 / 7.41 s (N=8) | 0.5605 |
| fr | 8 kHz telephone | 8 (0) | 4.9% (11/227 words; S 8, D 0, I 3) | 27/31 (87.1%) | 7.51 / 9.51 / 9.51 s (N=8) | 0.9123 |
| gsw | 16 kHz | 0 | not covered (no clips) | - | - | - |
| gsw | 8 kHz telephone | 0 | not covered (no clips) | - | - | - |
| de without p07 | 16 kHz | 7 (0) | 22.9% (32/140 words; S 16, D 2, I 14) | 10/23 (43.5%) | 3.01 / 7.86 / 7.86 s (N=7) | 0.5399 |
| de without p07 | 8 kHz telephone | 7 (0) | 22.1% (31/140 words; S 17, D 2, I 12) | 10/23 (43.5%) | 7.13 / 7.48 / 7.48 s (N=7) | 0.8553 |
| fr without p07 | 16 kHz | 7 (0) | 6.7% (12/180 words; S 7, D 1, I 4) | 20/23 (87.0%) | 3.35 / 7.41 / 7.41 s (N=7) | 0.6269 |
| fr without p07 | 8 kHz telephone | 7 (0) | 5.0% (9/180 words; S 6, D 0, I 3) | 21/23 (91.3%) | 7.51 / 7.92 / 7.92 s (N=7) | 0.9577 |
| gsw without p07 | 16 kHz | 0 | not covered (no clips) | - | - | - |
| gsw without p07 | 8 kHz telephone | 0 | not covered (no clips) | - | - | - |

Word error rate: (substitutions + deletions + insertions) / words of the line read, summed over the clips; words are lowercased, punctuation removed, digits kept as digits. Real-time factor: seconds to transcript / seconds of audio (below 1 = faster than the caller speaks).

## Per clip

| Clip | 16 kHz: WER, fields, s | 8 kHz telephone: WER, fields, s |
|---|---|---|
| p01_de_piper | 3/18, 4/5, 3.01 | 3/18, 4/5, 7.09 |
| p01_fr_piper | 0/23, 5/5, 6.86 | 0/23, 5/5, 7.00 |
| p02_de_piper | 6/19, 0/3, 7.04 | 6/19, 0/3, 7.16 |
| p02_fr_piper | 0/21, 3/3, 7.14 | 0/21, 3/3, 6.46 |
| p03_de_piper | 6/20, 0/4, 7.86 | 6/20, 0/4, 3.21 |
| p03_fr_piper | 3/25, 3/4, 7.41 | 2/25, 3/4, 7.66 |
| p04_de_piper | 3/18, 2/3, 2.56 | 3/18, 2/3, 7.13 |
| p04_fr_piper | 1/24, 2/3, 2.79 | 0/24, 3/3, 7.74 |
| p05_de_piper | 5/25, 1/3, 2.81 | 3/25, 1/3, 7.48 |
| p05_fr_piper | 1/36, 2/3, 3.13 | 1/36, 2/3, 7.92 |
| p06_de_piper | 2/15, 1/2, 2.64 | 2/15, 1/2, 7.05 |
| p06_fr_piper | 0/19, 2/2, 2.66 | 0/19, 2/2, 6.64 |
| p07_de_piper | 42/56, 2/8, 5.58 | 42/56, 2/8, 12.00 |
| p07_fr_piper | 1/47, 7/8, 3.79 | 2/47, 6/8, 9.51 |
| p08_de_piper | 7/25, 2/3, 3.34 | 8/25, 2/3, 7.22 |
| p08_fr_piper | 7/32, 3/3, 3.35 | 6/32, 3/3, 7.51 |

### Wrong fields, 16 kHz (23)
- p01_de_piper: vaccines: expected ["influenza"], got (not heard)
- p02_de_piper: vaccines: expected ["herpes_zoster"], got (not heard)
- p02_de_piper: canton: expected "VD", got (not heard)
- p02_de_piper: age_years: expected 55, got (not heard)
- p03_de_piper: vaccines: expected ["herpes_zoster"], got (not heard)
- p03_de_piper: canton: expected "VD", got (not heard)
- p03_de_piper: age_years: expected 55, got (not heard)
- p03_de_piper: immunodeficiency: expected "moderate", got (not heard)
- p03_fr_piper: immunodeficiency: expected "moderate", got (not heard)
- p04_de_piper: age_years: expected 31, got 30
- p04_fr_piper: age_years: expected 31, got (not heard)
- p05_de_piper: age_years: expected 45, got (not heard)
- p05_de_piper: vaccination_record_available: expected false, got (not heard)
- p05_fr_piper: vaccines: expected ["dtp_booster"], got (not heard)
- p06_de_piper: vaccines: expected ["influenza"], got (not heard)
- p07_de_piper: vaccines: expected ["influenza", "herpes_zoster"], got ["influenza"]
- p07_de_piper: age_years: expected 55, got (not heard)
- p07_de_piper: pregnant: expected false, got (not heard)
- p07_de_piper: immunodeficiency: expected "none", got (not heard)
- p07_de_piper: conditions: expected [], got (not heard)
- p07_de_piper: nursing_home_resident: expected false, got (not heard)
- p07_fr_piper: nursing_home_resident: expected false, got (not heard)
- p08_de_piper: vaccines: expected ["influenza"], got (not heard)

### Wrong fields, 8 kHz telephone (23)
- p01_de_piper: vaccines: expected ["influenza"], got (not heard)
- p02_de_piper: vaccines: expected ["herpes_zoster"], got (not heard)
- p02_de_piper: canton: expected "VD", got (not heard)
- p02_de_piper: age_years: expected 55, got (not heard)
- p03_de_piper: vaccines: expected ["herpes_zoster"], got (not heard)
- p03_de_piper: canton: expected "VD", got (not heard)
- p03_de_piper: age_years: expected 55, got (not heard)
- p03_de_piper: immunodeficiency: expected "moderate", got (not heard)
- p03_fr_piper: immunodeficiency: expected "moderate", got (not heard)
- p04_de_piper: age_years: expected 31, got 30
- p05_de_piper: vaccines: expected ["dtp_booster"], got (not heard)
- p05_de_piper: vaccination_record_available: expected false, got (not heard)
- p05_fr_piper: vaccines: expected ["dtp_booster"], got (not heard)
- p06_de_piper: vaccines: expected ["influenza"], got (not heard)
- p07_de_piper: vaccines: expected ["influenza", "herpes_zoster"], got ["influenza"]
- p07_de_piper: age_years: expected 55, got (not heard)
- p07_de_piper: pregnant: expected false, got (not heard)
- p07_de_piper: immunodeficiency: expected "none", got (not heard)
- p07_de_piper: conditions: expected [], got (not heard)
- p07_de_piper: nursing_home_resident: expected false, got (not heard)
- p07_fr_piper: vaccines: expected ["influenza", "herpes_zoster"], got ["influenza"]
- p07_fr_piper: nursing_home_resident: expected false, got (not heard)
- p08_de_piper: vaccines: expected ["influenza"], got (not heard)
