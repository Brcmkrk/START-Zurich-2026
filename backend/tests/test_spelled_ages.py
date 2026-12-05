"""Ages written as words are read like digits; number words that are not an age stay unread."""
import pytest

from navigator.ask import extract


@pytest.mark.parametrize("q,age", [
    ("I am fourty-four and pregnant, and live in Bern, and wants to vaccinate against COVID", 44),
    ("i am forty four, pregnant, bern, covid", 44),
    ("He is twenty-one, Bern, FSME", 21),
    ("She is seventy years old, Zurich, flu", 70),
    ("Ich bin vierundvierzig und schwanger, wohne in Bern, Covid-Impfung?", 44),
    ("Ich bin einundsiebzig, Zürich, Grippe", 71),
    ("J'ai quarante-quatre ans, enceinte, Lausanne, covid", 44),
    ("J'ai soixante-douze ans, Lausanne, grippe", 72),
    ("J'ai quatre-vingt-deux ans, Genève, grippe", 82),
])
def test_spelled_age(q, age):
    assert extract(q)["patient"].get("age_years") == age


@pytest.mark.parametrize("q", ["I had two doses of covid, Zurich, flu", "Ich hatte zwei Dosen Grippe, Zürich"])
def test_number_word_that_is_not_an_age(q):
    assert "age_years" not in extract(q)["patient"]


def test_digits_win_over_words():
    assert extract("I am one of the patients, 70, Zurich")["patient"]["age_years"] == 70
