"""Finding 7 (consumer run, design/consumer/): the evidence /api/ask shows under each fact ("read.evidence") must be
words of the question, never a cut stem such as "diabet" for "Diabetes". This is an API design choice with no clinical
source. The test calls the reader directly: /api/ask returns extract(question) unchanged as "read" (ask.py), so it
runs without the data pack.

Each evidence string is split into its spans (" + " joins several, a due month carries " (mid-month assumed)"), then
located case-insensitively in the question; a span passes if one occurrence starts and ends at a word boundary."""
import pytest

from navigator.ask import extract

QUESTIONS = [
    # consumer run questions (j06/j07, j10, j15)
    "Grüezi, mein Vater ist 58 Jahre alt, hat Diabetes Typ 2 und wohnt in St. Gallen. Er möchte sich gegen "
    "Pneumokokken und Grippe impfen lassen. Geht das bei Ihnen, und zahlt das die Krankenkasse?",
    "Bonjour, mon père a 58 ans, il a un diabète de type 2 et vit à Saint-Gall. Il voudrait se faire vacciner contre "
    "les pneumocoques et la grippe. C'est possible chez vous et la caisse paie ?",
    "Bonjour, j'ai 45 ans, j'habite à Sion. Je prends du méthotrexate pour une polyarthrite. Je voudrais le vaccin "
    "contre le zona et celui contre la fièvre jaune pour un voyage. C'est possible ici et c'est remboursé ?",
    "Grüezi, ich wohne in Lugano und bin in der 28. Schwangerschaftswoche. Kann ich heute hier die Grippeimpfung und "
    "eine Covid-Auffrischimpfung bekommen? Zahlt das die Krankenkasse?",
    "Bonjour, je vis à Lugano et je suis enceinte de 28 semaines. Est-ce que je peux faire le vaccin contre la grippe "
    "et un rappel Covid ici aujourd'hui ? Est-ce que l'assurance paie ?",
    "Hi, I live in Lugano and I'm 28 weeks pregnant. Can I get my flu jab and a Covid booster here today? Will my "
    "insurance pay?",
    # further counter questions
    "Meine Mutter ist 72, wohnt in Bern, hat eine Herzinsuffizienz und ist an der Dialyse. Kann sie heute die "
    "Grippeimpfung bekommen?",
    "Bonjour, j'ai 67 ans, je vis à Genève, j'ai une leucémie et je suis sous chimiothérapie. Puis-je faire le vaccin "
    "contre le zona ?",
    "I'm 40, live in Zurich, had a kidney transplantation last year and take prednisone. Can I get the flu shot?",
]


def _spans(evidence: dict):
    for fact, val in evidence.items():
        for s in (val if isinstance(val, list) else [val]):
            s = s.removesuffix(" (mid-month assumed)")
            for part in s.split(" + "):
                yield fact, part


def _whole_words(question: str, span: str) -> bool:
    t, s = question.lower(), span.lower()
    i = t.find(s)
    while i >= 0:
        j = i + len(s)
        if (i == 0 or not t[i - 1].isalnum()) and (j == len(t) or not t[j].isalnum()):
            return True
        i = t.find(s, i + 1)
    return False


@pytest.mark.parametrize("question", QUESTIONS, ids=[q[:30] for q in QUESTIONS])
def test_evidence_spans_start_and_end_at_word_boundaries(question):
    evidence = extract(question)["evidence"]
    cut = [(fact, span) for fact, span in _spans(evidence) if not _whole_words(question, span)]
    assert cut == []
