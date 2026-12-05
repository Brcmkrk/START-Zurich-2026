# Phone test in English: what the Caller says

For the live test with the call monitor (`voice/README.md`, "Live monitor"). Caller = Cem on his phone. Operator =
Efe at the laptop, watching `http://127.0.0.1:8765`.

Rules for the Caller:
- Speak at normal speed. Wait until the assistant has finished before you answer; it does not listen while it talks.
- Do not say a real name, a real insurance number or real health data. The personas are invented.
- If the assistant says "Sorry, I did not understand", say the same line again.

## Start of every call

1. Cem calls Efe. Efe accepts the call **on the laptop**.
2. The assistant asks: "Hello. Which language would you like: English, German or French?"
3. **Caller:** "English, please."
4. The assistant greets ("Hello, you are talking to the pharmacy's automatic assistant ...") and asks which
   vaccination it is about.

## Scene A: flu shot, 67 years old

| Who | Line |
|---|---|
| Caller | "Yes, hello. Um, I would like the flu shot. I am 67 years old. And I have no immunodeficiency, nothing." |
| Assistant | asks whether you have your vaccination record |
| Caller | "Yes, I have it." |
| Assistant | reads the answer: influenza, due now, recommended yearly from 65 |
| Caller | "No, thank you. Goodbye." |

Expected on the page: recommended `recommended` (`flu.rec.age65`), pharmacy `allowed` (`canton.ZH.influenza`),
coverage today `covered_with_medical_order`, from 2027 `covered_pharmacy`.

## Scene B + C: shingles, 55 years old, then methotrexate (the verdict flips)

One call, do not hang up between B and C.

| Who | Line |
|---|---|
| Caller | "Hello. It's about, um, shingles. I am fifty... no, wait: I am 55." |
| Assistant | asks about immunodeficiency or medicines that weaken the immune system |
| Caller | "No. No, nothing." |
| Assistant | reads the answer: shingles, not recommended, only from 65 without immunodeficiency |
| Caller | "Oh, wait. Um, I take methotrexate. Is that important?" |
| Operator | the page shows the Operator box: type `immunodeficiency=moderate`, press Confirm |
| Assistant | "Thank you, that changes the answer." Then: doctor needed, recommended from 50 with immunodeficiency |
| Caller | "No, thank you. Goodbye." |

Expected on the page after the flip: the card says "Verdict changed"; recommended `not_recommended` ->
`recommended` (`hz.rec.age50_immunodeficiency`), pharmacy `allowed` -> `doctor_needed`
(`canton.ZH.immunodeficiency`), coverage `not_covered` -> `covered_with_medical_order`.

## Scene D (optional): the language question in German

| Who | Line |
|---|---|
| Assistant | "Hello. Which language would you like: English, German or French?" |
| Caller | "Deutsch, bitte." |
| Assistant | greets in German ("Grüezi, Sie sprechen mit dem automatischen Assistenten ...") |
| Caller | "Es geht um die Gürtelrose. Ich bin fünfundfünfzig Jahre alt." |
| Assistant | asks the immunodeficiency question in German |
| Caller | "Nein, nichts." |
| Caller (after the answer) | "Nein danke. Auf Wiederhören." |

## What to write down

For each scene: did the assistant hear the line correctly (left side of the page), were the facts right (right
side), was the verdict the expected one, and how long from the end of your sentence to the assistant's first sound
(bottom row of the page, "End of speech to first sound").
