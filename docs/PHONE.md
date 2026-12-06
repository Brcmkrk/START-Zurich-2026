# Phone line to the local voice assistant: decision doc (proposal)

Status: proposal, 5 Dec 2026. All links opened on 5 Dec 2026 unless marked "not opened". Complements
`docs/VOICE_LOCAL.md` (faster-whisper, parser, `127.0.0.1:8000/api/decide`, Piper) and `docs/VOICE.md` (cloud variant).
Rule: only the normal phone call travels over the phone network; speech-to-text, parsing, decision and text-to-speech
stay on the laptop. Prices are shop or vendor list prices seen on the day, otherwise marked **estimate**. Nothing
here is measured by us.

## 1. Swiss context

- **Analog/ISDN is gone at Swisscom.** Swisscom: "Ende Juni haben wir das Projekt All IP abgeschlossen", after
  migrating 2.3 million connections; circuit-switched (TDM) telephony ended
  ([Swisscom, Aug 2020](https://www.swisscom.ch/de/about/news/2020/08/10-piazzetta-ip-ist-alltag.html)). The plan was
  announced in 2014 for end 2017 and slipped ([Netzwoche 2019](https://www.netzwoche.ch/news/2019-02-20/all-ip-migration-das-ist-zu-beachten), not opened).
  Sunrise has its own ISDN/analog shutdown sheets, but we could not read the PDF: dates **not verified**.
- **So an "old analog desk phone" in a Swiss pharmacy today is plugged into the analog port of an IP router or ATA**,
  not into a copper PSTN line. Underneath it is always SIP/IP. (Inference from the above, not a survey.)
- **What SMEs buy now (Swisscom SME page):** Smart Business Connect with SIP trunking (for "certified" PBXs) or with
  Cloud PBX, Webex Communication, Microsoft Teams Telephony, beem Office, or a single line (Line Basic 25.25/month,
  Line Plus 39.50/month) ([Swisscom SME fixed network](https://www.swisscom.ch/en/business/sme/internet-fixednetwork-television/fixednetwork.html)).
  peoplefone vPBX (cloud PBX, "Hosted in Switzerland"): BASIC CHF 20/month for 1-5 users, PLUS CHF 30/month, with
  call forwarding, IVR, queues and softphones ([peoplefone vPBX](https://www.peoplefone.com/en-ch/customer/products/telephony/peoplefone-vpbx), vendor page).
  We found **no source on what Swiss pharmacies specifically use**; ask the case partner or a pharmacist.

| Product | Can we attach our own SIP endpoint? | Source |
|---|---|---|
| Swisscom residential/single line + Internet-Box | Yes: "Lokale IP-Telefonie" accounts on the router, max 10 per number, only on the local network; or "SIP credentials" (user, auth name, password; domain `voip.swisscom.ch`, proxy `fs1.voip.swisscom.ch`) usable anywhere; Swisscom gives no support for third-party clients | [local SIP](https://www.swisscom.ch/de/privatkunden/hilfe/festnetz/local-sip.html), [SIP credentials](https://www.swisscom.ch/en/residential/help/fixed-network/sip-credentials.html) |
| Swisscom Smart Business Connect (SIP trunk) | Trunk for a PBX; Swisscom says "certified" systems. innovaphone's test notes: TLS-only registration, media through an SBC, G.711 A/u-law; profile now deprecated | [Swisscom SME](https://www.swisscom.ch/en/business/sme/internet-fixednetwork-television/fixednetwork.html), [innovaphone wiki](https://wiki.innovaphone.com/?i=14782) |
| peoplefone (SIP trunk / vPBX) | SIP accounts used with third-party PBXs and phones (beroNet profile lists proxy `app1.peoplefone.ch` for CH); vPBX has softphones and call forwarding. Forwarding to an external SIP URI: **not verified** | [vPBX](https://www.peoplefone.com/en-ch/customer/products/telephony/peoplefone-vpbx), [beroNet profile](https://beronet.atlassian.net/wiki/spaces/PUB/pages/2194538517/peoplefone+-+SIP+Profile) (not opened) |
| Any cloud PBX / 3CX | Normal pattern: create an extension, register a SIP client, route "no answer after N s" or an IVR option to it | general practice, **not verified per vendor** |

## 2. Options to get call audio into and out of the laptop

Our app needs two audio streams: caller -> STT, and Piper -> caller. "Time" = our **estimate** for a hackathon team.

| | a. Smartphone + Phone Link (Bluetooth) + virtual cable | b. Wired cable (phone / desk headset port -> USB audio) | c. SIP client on the laptop | d. Analog phone/line via ATA | e. Cloud telephony (contrast) |
|---|---|---|---|---|---|
| Hardware / software | Windows PC with Bluetooth; Phone Link; VB-CABLE (donationware, [vb-audio](https://vb-audio.com/Cable/)); a second virtual cable for the return path (VB-CABLE A+B or VoiceMeeter, **price not checked**) | TRRS splitter + USB sound card with separate mic-in and line/headphone-out (**estimate** CHF 10-30); desk phone: RJ9 headset-to-USB adapter (**price not checked**); attenuator for line-to-mic level | SIP account or PBX extension; baresip (BSD-3, Windows 10+, WASAPI/PortAudio, G.722 + Opus, [repo](https://github.com/baresip/baresip)), MicroSIP (GPL-2, G.722/Opus, [site](https://www.microsip.org/)) + VB-CABLE, or pyVoIP (GPL-3, PCMA/PCMU 8 kHz only, raw audio in Python, [repo](https://github.com/tayler6000/pyVoIP)); PJSIP/pjsua2 (GPL-2, Python via SWIG, [repo](https://github.com/pjsip/pjproject)) | Grandstream HT813: 1 FXS + 1 FXO, 2 SIP profiles ([Grandstream](https://www.grandstream.com/products/gateways-and-atas/analog-telephone-adaptors/product/ht813)); Digitec brand page showed CHF 66.90 (search snippet, product page timed out) | Twilio number + Media Streams, or ElevenLabs phone agent |
| Windows setup | Pair phone, allow calls; set Windows default speaker = CABLE Input, default mic = 2nd cable; our app reads CABLE Output and plays TTS into the 2nd cable | Cable phone out -> USB in, USB out -> phone mic in; pick devices in our app | Register client; in our app read/write its audio (VB-CABLE) or use pyVoIP frames directly | ATA FXO on the analog line, ATA registers to our SIP client (or ATA FXS for the old phone); then as c | none locally |
| Time (estimate) | 30-60 min if it works; unknown if not | 30-45 min once parts are in hand | 1-2 h with an existing SIP account; account creation adds unknown time; pjsua2 build on Windows longer | 2-3 h, plus a real analog line we probably do not have | 1-2 h |
| Stage reliability | **Low-medium, unverified.** Microsoft documents calls for Android 10+ and iOS 15+ over Bluetooth ([setup](https://support.microsoft.com/help/4531605)), but no audio-device selector; users report it uses the default speakers/mic ([MS Q&A](https://learn.microsoft.com/en-us/answers/a/2058383), not opened); MS: no relay to Bluetooth headsets ([troubleshooting](https://support.microsoft.com/en-US/Windows/Apps/PhoneLink/troubleshooting-calls-in-the-Phone-Link)) | **Medium-high**: no pairing, no accounts; risks are levels, hum, echo | **High** once registered; risk = venue Wi-Fi/NAT; use a phone hotspot | Medium; more boxes | High, but violates "AI stays local" only if their STT/LLM is used |
| Audio quality | Bluetooth hands-free: narrowband or wideband depending on devices (**not verified**) | whatever the mobile call carries (VoLTE can be wideband, **not verified per call**) | G.711 = 8 kHz narrowband; G.722 = wideband if both ends support it (Swisscom SBCon tested G.711 only) | analog side narrowband | Twilio stream is "always" `audio/x-mulaw`, 8000 Hz ([docs](https://www.twilio.com/docs/voice/media-streams/websocket-messages)) |
| What leaves the device | the mobile call only | the mobile call only | call media to the SIP provider/PBX only | call media to the provider only | the whole call audio goes to Twilio's media servers and then to your WebSocket server ([docs](https://www.twilio.com/docs/voice/media-streams)); with ElevenLabs, STT/LLM/TTS run in their cloud |
| Real pharmacy | Poor: ties up a staff phone, one call at a time | Poor-medium: one line, cable clutter at the counter | **Best fit**: PBX routes overflow or an IVR option to an extension on a small local box | For the rare pharmacy still on a real analog line or an old phone system | What existing vendors sell; contradicts the "on-device" brief |

Notes:
- **Asterisk** (GPL-2) is "developed and tested primarily on GNU/Linux"; Windows is not mentioned
  ([repo](https://github.com/asterisk/asterisk)) -> WSL2/Docker only, too much for Saturday. **FreeSWITCH** offers a
  Windows x64 installer ([repo](https://github.com/signalwire/freeswitch)); licence MPL 1.1 (LICENSE file not opened).
  Neither is needed for one call: a SIP user agent (baresip / pyVoIP) is enough.
- **Licences for the pitch repo:** GPL tools (MicroSIP, pyVoIP, PJSIP) are fine to *run* as separate programs; if we
  import pyVoIP or pjsua2 into our Python code, our backend becomes a GPL derivative. baresip (BSD) avoids that.
- **VB-CABLE gotcha:** sample-rate mismatch between devices is a common failure; set both ends to the same rate
  (troubleshooting article, [EaseUS](https://voicechanger.easeus.com/resources/vb-audio-virtual-cable-not-working.html), not opened).

## 3. Speech quality on phone audio

- Whisper resamples all input to 16 kHz ("All audio is re-sampled to 16,000 Hz", [Whisper paper](https://ar5iv.labs.arxiv.org/html/2212.04356), Sec. 2.2).
  Upsampling 8 kHz phone audio adds no information; the 4-8 kHz band is simply missing.
- Published English telephone results (Whisper paper, Table 2, large-v2, short-form, WER %): **CallHome 17.6,
  Switchboard 13.8** (wav2vec 2.0: 34.8 / 28.3). We found **no published WER for German/French on 8 kHz calls**,
  and none for the `small` model we plan to run. Our own measurement: `eval/results/2026-12-05-voice-telephone.md`
  (faster-whisper `small`, 8 clips per language): German WER 37.8% at 16 kHz vs 37.2% on simulated 8 kHz telephone
  (22.9% vs 22.1% without p07, the clip that switches to French); French 5.7% vs 4.9%; fields correct de 12/31 in
  both, fr 27/31 in both. Caveats from that file: synthetic Piper voices (one per language), telephone audio
  simulated (8 kHz, 300-3400 Hz, G.711 mu-law; no noise, echo, packet loss or Bluetooth codec), no Swiss German, and
  the timing difference between conditions is not established. Real phone calls are still unmeasured.
- Mitigations: (1) prefer wideband end to end (G.722 / HD voice / VoLTE) where the PBX and phone allow; (2) resample
  8 kHz -> 16 kHz with a proper filter (e.g. `soxr`/`scipy`) before faster-whisper, never feed 8 kHz as 16 kHz;
  (3) fixed `language` per call, set by an IVR choice ("Deutsch 1, francais 2"); (4) closed questions with short answers
  (yes/no, age as a number) and read-back confirmation, because there is no confirm screen for a caller;
  (5) DTMF fallback ("press 1 for yes") through RFC 2833, which the Swisscom trunk supports per innovaphone.
- **No push-to-talk on a call**, so turn-taking needs voice activity detection:
  Silero VAD (MIT, [LICENSE](https://raw.githubusercontent.com/snakers4/silero-vad/master/LICENSE); supports 8000 and
  16000 Hz; vendor claim "less than 1ms" per 30+ ms chunk on one CPU thread, [repo](https://github.com/snakers4/silero-vad))
  or py-webrtcvad (MIT, [LICENSE](https://raw.githubusercontent.com/wiseman/py-webrtcvad/master/LICENSE); 8/16/32/48 kHz,
  10/20/30 ms frames, [repo](https://github.com/wiseman/py-webrtcvad)). End of turn = ~700 ms silence (**estimate, tune**).
  Barge-in: stop Piper playback when VAD fires during TTS; on a wired/Bluetooth path our own TTS can leak back in
  (echo), so mute STT while speaking in the demo and add barge-in only if echo is controlled.

## 4. Recommendation

**(i) Demo on Saturday (least risk):** a team smartphone receives a judge's real call and is **wired** to the laptop
through a USB sound card (option b), with the laptop's mic/speaker on speakerphone as the instant fallback.
Spend at most 20 minutes testing Phone Link + VB-CABLE (option a): if Windows' default devices carry the call, it
removes the cables; if not, drop it. If a team member has Swisscom SIP credentials or a peoplefone account already,
baresip + VB-CABLE (option c) is the stronger demo because it is the production path. Proof of locality as in
`VOICE_LOCAL.md`: Wi-Fi only for the call path, `netstat` shows no other remote connections for our processes.

**(ii) Pitch, production setup:** the pharmacy's existing cloud PBX or SIP trunk (Swisscom Smart Business Connect,
peoplefone vPBX, 3CX) routes "not answered after N seconds" or an IVR option to a SIP extension on a small box in the
pharmacy (mini PC). The box runs a BSD-licensed SIP agent (baresip), Silero VAD, faster-whisper, the parser, the
engine and Piper; only the call media crosses the network, as today. Legacy analog setups get a Grandstream-type ATA.
No recording, no transcript stored, call ends with a hand-off to the pharmacist.

**(iii) Test plan for the demo option (first 30 minutes):**
1. (0-5) Plug USB sound card; Windows Sound settings: note device names; set both to 16-bit 48 kHz (or 16 kHz).
2. (5-10) Cable phone headset-out -> USB mic-in (via attenuator if available), USB out -> phone mic (TRRS splitter).
3. (10-15) Call the team phone from another phone; record 20 s on the laptop with Audacity/`sounddevice`; check level
   (peaks around -12 dBFS, no clipping, no hum). Play a WAV into USB out; caller must hear it clearly.
4. (15-20) Feed the live stream to Silero VAD + faster-whisper `small` (`language="de"`); speak persona 1; log
   transcript and time from end of speech to text.
5. (20-25) Full loop: VAD turn -> parse -> `/api/decide` -> Piper -> USB out. Mute STT while TTS plays.
6. (25-30) Repeat persona 3 (methotrexate flip) and one French call; write down failures; decide go/no-go and keep
   speakerphone fallback ready. In parallel (separate person): Phone Link + VB-CABLE 20-minute timebox.

**(iii-b) Decision (Efe, 5 Dec): try Phone Link first, because it costs nothing.** The USB sound card stays as plan B.
Checked on the demo laptop: Intel Bluetooth adapter present, Phone Link (`Microsoft.YourPhone` 1.26102) installed, and
WASAPI **loopback** capture of the speaker works (Python `soundcard`, BSD-3; a played 440 Hz tone was captured). That
means the caller's voice can be read from the speaker output with **no** virtual cable, so only **one** VB-CABLE is
needed, for the return path (Piper -> Phone Link's microphone).

Phone Link test (about 30 minutes, Efe's phone, fictional personas only):
1. (0-5) Phone Link: pair the phone, turn on "Calls" (Android: Bluetooth hands-free; iPhone: supported since 2023).
   Call the paired phone from a second phone and answer **on the laptop**. Pass: the caller is heard on the laptop
   speaker and the laptop mic reaches the caller.
2. (5-10) Run the loopback probe (`python scripts/phonelink_probe.py 15`, records the speaker output to a WAV and prints the level
   per second) while the caller speaks persona 1. Pass: level bars move while the caller talks; the WAV is
   intelligible. Bluetooth hands-free audio is 8 kHz (16 kHz with wideband speech), same quality limit as section 3.
3. (10-15) Run faster-whisper `small` on that WAV (`language="de"`). Pass: age, canton and vaccine come out right.
4. (15-25) Return path, two ways, take the first that works:
   - **No install:** Piper plays on the laptop speaker and the laptop mic picks it up. Risk: call echo
     cancellation may suppress it.
   - **VB-CABLE (free, donationware; Efe installs it himself):** set "CABLE Output" as the default communication
     microphone, Piper plays into "CABLE Input". Pass: the caller hears Piper clearly.
   - **Result (Efe, 5 Dec, observed in one test, not measured):** the no-install path failed: the call's echo
     cancellation suppressed Piper played on the speaker and picked up by the laptop mic. VB-CABLE is the return path.
5. (25-30) Full loop with persona 3 (methotrexate flip): loopback -> VAD -> Whisper -> parser -> `/api/decide` ->
   Piper -> return path. Mute STT while TTS plays (or the loopback hears our own voice). Go / no-go; on no-go, buy the
   USB sound card (plan B above).

**(iv) Open questions for the team:**
1. Does anyone have Swisscom SIP credentials, a peoplefone/sipcall account, or a PBX extension we may use today?
2. Which phone do we use (Android or iPhone), and does the demo laptop have Bluetooth with hands-free calling?
3. Who buys the USB sound card / TRRS splitter today, and where (shop opening hours Saturday)?
4. Does the case partner accept a phone channel at all (see `VOICE.md` questions) and an IVR language choice?
5. Contract: new endpoint for streamed audio or reuse `/api/voice/transcribe` per turn (decision with `jr`, `merouane`).

## 5. Swiss legal notes (short, not legal advice)

- **Say it is automated.** The FDPIC (EDÖB) states the revised DSG applies directly to AI processing and that users
  have a right to know "ob sie mit einer Maschine sprechen oder korrespondieren"
  ([EDÖB, 9 Nov 2023](https://www.edoeb.admin.ch/de/09112023-geltendes-dsg-ist-auf-ki-anwendbar)). Greeting:
  "Sie sprechen mit dem automatischen Assistenten der Apotheke; es wird kein Ton aufgezeichnet."
- **No recording.** Recording a non-public conversation without consent is a criminal offence (Art. 179bis/179ter
  StGB; secondary sources only: [lawbrary](https://lawbrary.ch/law/art/STGB-v2020.07-en-art-179bis), not opened; official
  Fedlex text **not verified**). We hold audio in memory per turn and never write it to disk or logs.
- **Health data are sensitive personal data** (DSG Art. 5 lit. c, cited from the EDÖB guide in `VOICE.md`; not
  re-opened here). Duty to inform (DSG Art. 19) and pharmacists' professional secrecy (Art. 321 StGB): **not verified**,
  ask the case partner or a lawyer. The carrier and PBX provider still see call metadata (numbers, times); that is the same as any call.

## What we could not verify

Sunrise/Salt analog-ISDN dates; what Swiss pharmacies actually use; G.722 and SIP-URI forwarding at peoplefone and
Swisscom Business; whether Phone Link call audio follows the Windows default devices (needs our test); Bluetooth
codec actually used; German/French Whisper WER on real 8 kHz calls (only synthetic voices on simulated telephone
audio are measured, `eval/results/2026-12-05-voice-telephone.md`); prices of RJ9-USB adapters and VB-CABLE A+B.
